# Deployment

The dashboard is one process with no database. Anything that runs a container runs it.

## Keep it private

The page has no login, and it shows your repository and runner names. The container
publishes port 8080 on `127.0.0.1` only. To reach it from other machines, choose one:

- **A private network** such as Tailscale or WireGuard. Change the port line in
  `compose.yaml` to your tailnet address, such as `"100.64.0.5:8080:8080"`.
- **A proxy that asks for a login.** For example, Caddy with basic authentication:

  ```caddy
  runners.example.com {
    basic_auth {
      # caddy hash-password --plaintext 'your password'
      you $2a$14$replace-with-the-hash
    }
    reverse_proxy 127.0.0.1:8080
  }
  ```

  Cloudflare Access, oauth2-proxy and Authelia work the same way.

## Start on boot

`restart: unless-stopped` in `compose.yaml` restarts the container when it fails. Docker also
starts it after a reboot.

With rootless Podman, run it as a systemd user service. Save this as
`~/.config/containers/systemd/runner-dashboard.container`:

```ini
[Container]
Image=ghcr.io/piccolecose/runner-dashboard:latest
PublishPort=127.0.0.1:8080:8080
EnvironmentFile=%h/runner-dashboard/.env
HealthCmd=wget -qO- http://127.0.0.1:8080/health

[Service]
Restart=always

[Install]
WantedBy=default.target
```

Then:

```bash
systemctl --user daemon-reload
systemctl --user start runner-dashboard
loginctl enable-linger "$USER"    # keep it running after you log out
```

## Upgrade

```bash
docker compose pull && docker compose up -d
```

The dashboard keeps no data, so there is nothing to migrate. The chart's history starts again.

## Resources

Measured on a token that administers 511 repositories, watching 22 runners:

| | |
|---|---|
| Memory | about 140 MB |
| Container image | about 190 MB |
| Page render | about 1 ms |
| First scan | about 35 s |
| GitHub requests | close to none while nothing changes, because unchanged answers are free |

## Stop using it

Stop the container and delete the token at https://github.com/settings/tokens. The dashboard
stores nothing, so there is nothing to export or clean up.
