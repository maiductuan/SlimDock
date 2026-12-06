# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `0.1.x` | Yes |

## Security Architecture

- **No exposed TCP Docker socket**: SlimDock bridges traffic exclusively over local Windows Named Pipes (`\\.\pipe\slimdock_engine` and `\\.\pipe\docker_engine`) to WSL2 Unix sockets (`/var/run/docker.sock`), avoiding unauthenticated TCP port `2375`.
- **Minimal elevation**: SlimDock runs entirely under standard user privileges. Administrator (UAC) elevation is requested only if the user explicitly triggers WSL2 feature installation (`Auto-Install WSL2`).
- **Safe `PATH` updates**: User `PATH` modifications write strictly to `HKCU\Environment\Path` as `REG_EXPAND_SZ` without truncating or expanding existing environment variables.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report security issues privately by emailing:
- **Email**: `maituan1502k@gmail.com`

Include as much detail as possible (steps to reproduce, affected version, Windows/WSL2 version, and potential impact). You will receive an acknowledgment and remediation plan as soon as possible.
