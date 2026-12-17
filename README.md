# Actions runner dashboard

Shows every self-hosted GitHub Actions runner you administer, across all your
repositories and organizations, and whether each one is busy, idle or offline.

Status comes from the GitHub API, so runners on any machine appear. Nothing is
installed on the runner machines.

## Run it

Create a [classic token](https://github.com/settings/tokens) with the `repo` and
`admin:org` scopes. GitHub requires both to list runners. The dashboard only
sends read requests, but the token itself can do far more, so store it with care.

```bash
cp .env.example .env    # then set GITHUB_TOKEN
podman compose up --build --detach
```

Open http://localhost:8080. The first scan takes about 35 seconds for 500
repositories, and runners appear as it finds them.

To run it without a container, use Node 24:

```bash
pnpm install
node --env-file=.env src/main.ts
```

## Configuration

| Variable | Default | What it does |
|---|---|---|
| `GITHUB_TOKEN` | none, required | Reads runner status from GitHub |
| `EXCLUDED_OWNERS` | empty | Users and organizations to leave out, separated by commas |
| `REFRESH_SECONDS` | `30` | Time between status checks, from 5 to 3600 |
| `SCAN_MINUTES` | `15` | Time between searches for new runners, from 5 to 1440 |
| `HOST` | `127.0.0.1` | Address to listen on. The container sets `0.0.0.0` |
| `PORT` | `8080` | Port to listen on |

`compose.yaml` passes the first four. Change its `ports` entry to publish the
dashboard elsewhere.

## How it works

One Node process serves the page and polls GitHub. It holds everything in memory.

- **Scan.** Lists every organization you belong to and every repository you
  administer, then asks each for its runners. Archived repositories are skipped.
- **Refresh.** Asks again only where runners have been seen.

GitHub does not count unchanged answers against the limit of 5,000 requests an
hour, so repeat scans cost little. The page shows how many requests are left.

If GitHub stops answering, the page keeps the last known statuses and says how
old they are.

`GET /api/runners` returns the same data as JSON. `GET /health` answers when the
server is up.

## Limits

- **No login.** Anyone who can open the page sees your repository and runner
  names. It listens on this machine only. Put a proxy that asks for a login in
  front before you share it.
- **No host names.** GitHub does not report which machine a runner is on. Put the
  machine name in the runner name.
- **No history.** Restarting clears everything, and the next scan rebuilds it.
- **New runners can take up to 15 minutes to appear** if their repository had none
  before. Restart the server to scan at once.

## Development

```bash
mise install
pnpm install
hk install
pnpm verify
```

`public/tokens.css` and `public/components.css` are copies from
`joshghent/turbotechnologies-brand`. Change them there.
