use futures_util::future::poll_fn;
use std::collections::VecDeque;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;
use tokio_util::compat::TokioAsyncReadCompatExt;

pub const HANDSHAKE_MAGIC: &[u8; 8] = b"SLIMMUX1";

pub struct AsyncDuplex<R, W> {
    reader: R,
    writer: W,
}

impl<R, W> AsyncDuplex<R, W> {
    pub fn new(reader: R, writer: W) -> Self {
        Self { reader, writer }
    }
}

impl<R: AsyncRead + Unpin, W: Unpin> AsyncRead for AsyncDuplex<R, W> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.reader).poll_read(cx, buf)
    }
}

impl<R: Unpin, W: AsyncWrite + Unpin> AsyncWrite for AsyncDuplex<R, W> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.writer).poll_write(cx, buf)
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.writer).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.writer).poll_shutdown(cx)
    }
}

#[derive(Clone)]
pub struct MuxClient {
    open_tx: mpsc::UnboundedSender<oneshot::Sender<Result<yamux::Stream, String>>>,
    alive: Arc<AtomicBool>,
}

impl MuxClient {
    pub fn spawn<T>(io: T) -> (Self, JoinHandle<()>)
    where
        T: AsyncRead + AsyncWrite + Send + Unpin + 'static,
    {
        let mut cfg = yamux::Config::default();
        cfg.set_max_num_streams(512);
        let mut conn = yamux::Connection::new(io.compat(), cfg, yamux::Mode::Client);

        let (open_tx, mut open_rx) =
            mpsc::unbounded_channel::<oneshot::Sender<Result<yamux::Stream, String>>>();
        let alive = Arc::new(AtomicBool::new(true));
        let alive_flag = alive.clone();

        let handle = tokio::spawn(async move {
            let mut pending: VecDeque<oneshot::Sender<Result<yamux::Stream, String>>> =
                VecDeque::new();
            let mut rx_closed = false;

            let _ = poll_fn(|cx| {
                loop {
                    let mut made_progress = false;

                    if !rx_closed {
                        loop {
                            match open_rx.poll_recv(cx) {
                                Poll::Ready(Some(tx)) => {
                                    pending.push_back(tx);
                                    made_progress = true;
                                }
                                Poll::Ready(None) => {
                                    rx_closed = true;
                                    break;
                                }
                                Poll::Pending => break,
                            }
                        }
                    }

                    while !pending.is_empty() {
                        match conn.poll_new_outbound(cx) {
                            Poll::Ready(Ok(stream)) => {
                                if let Some(tx) = pending.pop_front() {
                                    let _ = tx.send(Ok(stream));
                                }
                                made_progress = true;
                            }
                            Poll::Ready(Err(e)) => {
                                let msg = format!("yamux outbound error: {e}");
                                while let Some(tx) = pending.pop_front() {
                                    let _ = tx.send(Err(msg.clone()));
                                }
                                return Poll::Ready(());
                            }
                            Poll::Pending => break,
                        }
                    }

                    match conn.poll_next_inbound(cx) {
                        Poll::Ready(Some(Ok(_inbound))) => {
                            made_progress = true;
                        }
                        Poll::Ready(Some(Err(_))) | Poll::Ready(None) => {
                            while let Some(tx) = pending.pop_front() {
                                let _ = tx.send(Err("yamux connection closed".to_string()));
                            }
                            return Poll::Ready(());
                        }
                        Poll::Pending => {}
                    }

                    if !made_progress {
                        return Poll::Pending;
                    }
                }
            })
            .await;

            alive_flag.store(false, Ordering::Release);
            while let Some(tx) = pending.pop_front() {
                let _ = tx.send(Err("yamux connection terminated".to_string()));
            }
        });

        (Self { open_tx, alive }, handle)
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::Acquire)
    }

    pub async fn open_stream(&self) -> Result<yamux::Stream, String> {
        if !self.is_alive() {
            return Err("WSL mux session is not alive".to_string());
        }
        let (tx, rx) = oneshot::channel();
        self.open_tx
            .send(tx)
            .map_err(|_| "WSL mux session closed".to_string())?;
        tokio::time::timeout(Duration::from_secs(5), rx)
            .await
            .map_err(|_| "Timed out opening WSL mux stream".to_string())?
            .map_err(|_| "WSL mux driver dropped stream request".to_string())?
    }
}

pub fn fnv1a_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

#[cfg(target_os = "windows")]
mod windows_pool {
    use super::*;
    use crate::engine::wsl::wsl_async_command;
    use std::process::Stdio;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::process::Child;
    use tokio::sync::Mutex;

    const RELAY_BIN: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/slimdock-relay"));

    struct ActiveSession {
        distro: String,
        client: MuxClient,
        driver: JoinHandle<()>,
        child: Child,
    }

    pub struct WslMuxPool {
        session: Mutex<Option<ActiveSession>>,
        connect_lock: Mutex<()>,
    }

    impl WslMuxPool {
        pub fn new() -> Self {
            Self {
                session: Mutex::new(None),
                connect_lock: Mutex::new(()),
            }
        }

        pub async fn is_connected_for(&self, distro: &str) -> bool {
            let guard = self.session.lock().await;
            guard
                .as_ref()
                .map(|s| s.distro == distro && s.client.is_alive())
                .unwrap_or(false)
        }

        pub async fn reset(&self) {
            let prev = self.session.lock().await.take();
            if let Some(mut s) = prev {
                s.driver.abort();
                let _ = s.child.kill().await;
                let _ = s.child.wait().await;
            }
        }

        pub async fn open_stream(&self, distro: &str) -> Result<yamux::Stream, String> {
            if RELAY_BIN.is_empty() {
                return Err("Embedded slimdock-relay binary is unavailable".to_string());
            }

            {
                let guard = self.session.lock().await;
                if let Some(sess) = guard.as_ref() {
                    if sess.distro == distro && sess.client.is_alive() {
                        let client = sess.client.clone();
                        drop(guard);
                        if let Ok(stream) = client.open_stream().await {
                            return Ok(stream);
                        }
                    }
                }
            }

            let _connect_guard = self.connect_lock.lock().await;
            {
                let guard = self.session.lock().await;
                if let Some(sess) = guard.as_ref() {
                    if sess.distro == distro && sess.client.is_alive() {
                        let client = sess.client.clone();
                        drop(guard);
                        if let Ok(stream) = client.open_stream().await {
                            return Ok(stream);
                        }
                    }
                }
            }

            self.reset().await;
            let new_session = Self::start_session(distro).await?;
            let client = new_session.client.clone();
            *self.session.lock().await = Some(new_session);
            client.open_stream().await
        }

        async fn deploy_relay_if_missing(distro: &str, remote_path: &str) -> Result<(), String> {
            let exists = wsl_async_command()
                .args(["-d", distro, "-u", "root", "--", "test", "-x", remote_path])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);

            if exists {
                return Ok(());
            }

            let tmp_path = format!("{remote_path}.tmp");
            let install_cmd = format!(
                "mkdir -p /run && cat > '{tmp_path}' && chmod 755 '{tmp_path}' && mv -f '{tmp_path}' '{remote_path}'"
            );
            let mut installer = wsl_async_command()
                .args(["-d", distro, "-u", "root", "--", "sh", "-c", &install_cmd])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .spawn()
                .map_err(|e| format!("Failed to launch relay installer in {distro}: {e}"))?;

            if let Some(mut stdin) = installer.stdin.take() {
                stdin
                    .write_all(RELAY_BIN)
                    .await
                    .map_err(|e| format!("Failed writing relay binary to {distro}: {e}"))?;
                stdin
                    .shutdown()
                    .await
                    .map_err(|e| format!("Failed closing installer stdin: {e}"))?;
            }

            let output = tokio::time::timeout(Duration::from_secs(15), installer.wait_with_output())
                .await
                .map_err(|_| "Timed out installing slimdock-relay inside WSL2".to_string())?
                .map_err(|e| format!("Failed waiting for relay installer: {e}"))?;

            if !output.status.success() {
                let err = String::from_utf8_lossy(&output.stderr);
                return Err(format!("Failed to install slimdock-relay: {err}"));
            }
            Ok(())
        }

        async fn start_session(distro: &str) -> Result<ActiveSession, String> {
            let hash = fnv1a_hex(RELAY_BIN);
            let remote_path = format!("/run/slimdock-relay-{hash}");
            Self::deploy_relay_if_missing(distro, &remote_path).await?;

            let mut child = wsl_async_command()
                .args([
                    "-d",
                    distro,
                    "-u",
                    "root",
                    "--",
                    &remote_path,
                    "/var/run/docker.sock",
                ])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .spawn()
                .map_err(|e| format!("Failed to start slimdock-relay in {distro}: {e}"))?;

            let mut stdout = child
                .stdout
                .take()
                .ok_or_else(|| "Missing slimdock-relay stdout".to_string())?;
            let stdin = child
                .stdin
                .take()
                .ok_or_else(|| "Missing slimdock-relay stdin".to_string())?;

            let mut magic = [0u8; 8];
            let handshake = tokio::time::timeout(
                Duration::from_secs(5),
                stdout.read_exact(&mut magic),
            )
            .await;

            match handshake {
                Ok(Ok(_)) if &magic == HANDSHAKE_MAGIC => {}
                Ok(Ok(_)) => {
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    return Err("Unexpected handshake banner from slimdock-relay".to_string());
                }
                Ok(Err(e)) => {
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    return Err(format!("slimdock-relay exited before handshake: {e}"));
                }
                Err(_) => {
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    return Err("Timed out waiting for slimdock-relay handshake".to_string());
                }
            }

            let (client, driver) = MuxClient::spawn(AsyncDuplex::new(stdout, stdin));
            tracing::info!("Persistent yamux WSL2 relay active for distro `{distro}`");

            Ok(ActiveSession {
                distro: distro.to_string(),
                client,
                driver,
                child,
            })
        }
    }
}

#[cfg(target_os = "windows")]
pub use windows_pool::WslMuxPool;

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::future::join_all;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_util::compat::FuturesAsyncReadCompatExt;

    #[test]
    fn fnv1a_hex_is_deterministic_and_sensitive() {
        let a = fnv1a_hex(b"slimdock-relay-v1");
        let b = fnv1a_hex(b"slimdock-relay-v1");
        let c = fnv1a_hex(b"slimdock-relay-v2");
        assert_eq!(a.len(), 16);
        assert_eq!(a, b);
        assert_ne!(a, c);
    }

    #[tokio::test]
    async fn mux_client_server_concurrent_streams_and_half_close() {
        let (client_io, server_io) = tokio::io::duplex(64 * 1024);
        let (client, client_driver) = MuxClient::spawn(client_io);

        let server_task = tokio::spawn(async move {
            let mut cfg = yamux::Config::default();
            cfg.set_max_num_streams(512);
            let mut conn = yamux::Connection::new(server_io.compat(), cfg, yamux::Mode::Server);
            while let Some(Ok(stream)) = poll_fn(|cx| conn.poll_next_inbound(cx)).await {
                tokio::spawn(async move {
                    let mut io = stream.compat();
                    let mut req = Vec::new();
                    let _ = io.read_to_end(&mut req).await;
                    let mut resp = b"ECHO:".to_vec();
                    resp.extend_from_slice(&req);
                    let _ = io.write_all(&resp).await;
                    let _ = io.shutdown().await;
                });
            }
        });

        let tasks = (0..20usize).map(|idx| {
            let c = client.clone();
            async move {
                let stream = c.open_stream().await.expect("open yamux stream");
                let mut io = stream.compat();
                let payload = format!("hello-stream-{idx}");
                io.write_all(payload.as_bytes()).await.expect("write");
                io.shutdown().await.expect("half-close write");

                let mut resp = Vec::new();
                io.read_to_end(&mut resp).await.expect("read response");
                assert_eq!(String::from_utf8_lossy(&resp), format!("ECHO:{payload}"));
            }
        });

        join_all(tasks).await;
        assert!(client.is_alive());

        client_driver.abort();
        server_task.abort();
    }
}
