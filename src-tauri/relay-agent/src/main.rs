use futures_util::future::poll_fn;
use std::path::Path;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::io::{self, AsyncRead, AsyncWrite, AsyncWriteExt, ReadBuf, Stdin, Stdout};
use tokio::net::UnixStream;
use tokio_util::compat::{FuturesAsyncReadCompatExt, TokioAsyncReadCompatExt};

const HANDSHAKE_MAGIC: &[u8; 8] = b"SLIMMUX1";

struct StdioDuplex {
    stdin: Stdin,
    stdout: Stdout,
}

impl AsyncRead for StdioDuplex {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.stdin).poll_read(cx, buf)
    }
}

impl AsyncWrite for StdioDuplex {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.stdout).poll_write(cx, buf)
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.stdout).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.stdout).poll_shutdown(cx)
    }
}

async fn bridge_stream(stream: yamux::Stream, sock_path: String) {
    let mut upstream = match UnixStream::connect(&sock_path).await {
        Ok(u) => u,
        Err(_) => return,
    };

    let mut mux_io = stream.compat();
    let (mut mux_read, mut mux_write) = io::split(&mut mux_io);
    let (mut up_read, mut up_write) = upstream.split();

    let mut to_up = std::pin::pin!(async {
        let _ = io::copy(&mut mux_read, &mut up_write).await;
        let _ = up_write.shutdown().await;
    });
    let mut from_up = std::pin::pin!(async {
        let _ = io::copy(&mut up_read, &mut mux_write).await;
        let _ = mux_write.shutdown().await;
    });

    tokio::select! {
        _ = &mut to_up => {
            let _ = tokio::time::timeout(Duration::from_secs(10), &mut from_up).await;
        }
        _ = &mut from_up => {}
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let sock_path = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "/var/run/docker.sock".to_string());

    if !Path::new(&sock_path).exists() {
        std::process::exit(1);
    }

    let mut stdout = tokio::io::stdout();
    if stdout.write_all(HANDSHAKE_MAGIC).await.is_err() || stdout.flush().await.is_err() {
        std::process::exit(2);
    }

    let stdio = StdioDuplex {
        stdin: tokio::io::stdin(),
        stdout,
    };

    let mut cfg = yamux::Config::default();
    cfg.set_max_num_streams(512);
    let mut conn = yamux::Connection::new(stdio.compat(), cfg, yamux::Mode::Server);

    loop {
        let next = poll_fn(|cx| conn.poll_next_inbound(cx)).await;
        match next {
            Some(Ok(stream)) => {
                let path = sock_path.clone();
                tokio::spawn(bridge_stream(stream, path));
            }
            Some(Err(_)) | None => break,
        }
    }
}
