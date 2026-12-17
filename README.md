<p align="center">
  <img src="public/icon.svg" width="56" height="56" alt="">
</p>

<h1 align="center">runner dashboard</h1>

<p align="center">
  Every self-hosted GitHub Actions runner you run, on one page.<br>
  Which ones are busy, which are idle, which have dropped off, and which GitHub will soon stop sending jobs to.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache--2.0-c2410c"></a>
  <a href="https://github.com/piccolecose/runner-dashboard/actions/workflows/verify.yml"><img alt="Build" src="https://github.com/piccolecose/runner-dashboard/actions/workflows/verify.yml/badge.svg"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img alt="The dashboard: totals for online, busy, idle and offline runners, a chart of busy against online runners over six hours, a map of every runner grouped by owner, and a table of runners." src="docs/screenshots/dashboard-light.png">
</picture>

<p align="center"><sub>Screenshots use a made-up fleet. <code>pnpm screenshots</code> makes them.</sub></p>

## Why

GitHub shows self-hosted runners one repository or one organization at a time. With runners
spread over a dozen repositories, two organizations and three machines, the question
"is anything free right now?" means opening a dozen settings pages.

This dashboard asks GitHub for all of them and puts the answer on one screen. It reads
from the GitHub API, so it sees runners on any machine, in any cloud, without an agent.

## What you get

- **Totals with a trend.** Online, busy, idle and offline counts, each with its recent shape.
- **Capacity chart.** Busy runners against online runners over 1, 6 or 24 hours, with a
  readout under the pointer or the arrow keys.
- **Fleet map.** One square per runner, grouped by owner. A busy fleet looks busy.
- **Runner table.** Status, how long it has had that status, where it is registered,
  system, version and labels. Filter by status or by text. Every row links to the
  runner's settings on GitHub.
- **Version warnings.** GitHub stops sending jobs to a runner 30 days after a newer
  release ships. The table marks runners that are behind, and in red the ones past that line.
- **Honest when it can't see.** If GitHub fails or the rate limit runs out, the page keeps
  the last known state and says how old it is.
- **JSON for your other tools.** `GET /api/runners`.

## Run it

You need Docker or Podman, and a GitHub token.

**1. Create a token.** Make a [classic personal access token](https://github.com/settings/tokens/new?scopes=repo,admin:org&description=runner%20dashboard)
with the `repo` and `admin:org` scopes. GitHub requires both to list runners. The dashboard
only sends read requests. The token can do more than read, so treat it like a password.

**2. Start the dashboard.**

```bash
git clone https://github.com/piccolecose/runner-dashboard.git
cd runner-dashboard
cp .env.example .env    # then put your token in GITHUB_TOKEN
docker compose up -d    # or: podman compose up -d
```

**3. Open http://localhost:8080.** The first scan checks every repository and organization
you administer. Runners appear as it finds them. For 500 repositories it takes about 35 seconds.

Without Compose:

```bash
docker run -d --name runner-dashboard -p 127.0.0.1:8080:8080 \
  -e GITHUB_TOKEN=ghp_yourtoken \
  -e OWNERS=your-user,your-org \
  ghcr.io/piccolecose/runner-dashboard:latest
```

Without a container, with Node 24 or later:

```bash
pnpm install --prod
node --env-file=.env src/main.ts
```

## Configuration

Set these in `.env` or the environment. Only the token is required.

| Variable | Default | What it does |
|---|---|---|
| `GITHUB_TOKEN` | none | Classic token with `repo` and `admin:org` |
| `OWNERS` | every owner | Users and organizations to watch, separated by commas. `OWNERS=octocat,acme` |
| `REFRESH_SECONDS` | `30` | How often to check runners already found. 5 to 3600 |
| `SCAN_MINUTES` | `15` | How often to look for runners in new places. 5 to 1440 |
| `TZ` | `UTC` | Time zone for the chart's time axis. `TZ=Europe/London` |
| `HOST` | `127.0.0.1` | Address to listen on. The container image sets `0.0.0.0` |
| `PORT` | `8080` | Port to listen on |

The server checks every value at start-up, and stops with a message naming the variable
if one is wrong. It prints the settings it runs with, with the token hidden.

`OWNERS` is the setting most people want. Your token probably reaches employers' or
clients' organizations too. List only the owners whose runners you want to see.

## How it works

```mermaid
flowchart LR
    browser[Browser] -- "page every 10 s" --> server
    subgraph server [runner dashboard: one Node process]
      inventory[Inventory<br>in memory] --- history[24 h history<br>in memory]
    end
    server -- "scan every 15 min" --> repos["GET /user/orgs<br>GET /user/repos<br>GET …/actions/runners"]
    server -- "refresh every 30 s" --> runners["GET …/actions/runners<br>where runners were seen"]
    repos & runners --> github[(GitHub API)]
```

- **Scan.** Lists the organizations you belong to and the repositories you administer,
  skips archived ones, and asks each for its runners.
- **Refresh.** Asks again only where runners have been seen. That keeps a 500-repository
  account at a handful of requests every 30 seconds.
- **Cost.** The server sends `If-None-Match` on every request, and GitHub does not count an
  unchanged answer against the 5,000 an hour limit. The header shows how many requests are left.
  If the limit runs out, the server stops asking until it resets.
- **State.** Everything lives in memory. There is no database. A restart clears the chart's
  history and the next scan rebuilds the rest.

The page is rendered on the server and works without JavaScript. A 6 KB script refreshes
it every 10 seconds and draws the chart readout.

## API

`GET /api/runners` returns the current state:

```json
{
  "scanCompletedAt": "2026-06-03T14:36:00.000Z",
  "scanError": null,
  "latestVersion": "2.325.0",
  "counts": { "busy": 7, "idle": 10, "offline": 2 },
  "runners": [
    {
      "id": 102,
      "name": "build-fsn1-01",
      "status": "busy",
      "since": "2026-06-03T14:36:00.000Z",
      "operatingSystem": "Linux",
      "architecture": "X64",
      "version": "2.325.0",
      "labels": ["docker"],
      "source": { "name": "northwind", "kind": "organization", "checkedAt": "…", "error": null }
    }
  ]
}
```

`since` is when the dashboard saw the status change. It is `null` until the first change.

`GET /health` answers `{"status":"ok"}` while the server runs.

## Limits

- **No login.** Anyone who can open the page sees your repository and runner names. It listens
  on this machine only. Before you share it, read [docs/deployment.md](docs/deployment.md).
- **No host names.** GitHub does not say which machine a runner is on. Put the machine in the
  runner's name, as in `build-fsn1-01`.
- **No job names.** The table says a runner is busy, but does not name the job.
- **Up to 15 minutes to find a runner in a new place.** A runner added to a repository or
  organization that had none appears at the next scan. Restart the server to scan at once.
- **History lasts until a restart.**

## More screenshots

| Busy runners over 24 hours | Phone |
|---|---|
| <img alt="The dashboard filtered to busy runners, with the chart readout showing the count at 06:42" src="docs/screenshots/busy-filter.png"> | <img alt="The dashboard on a narrow screen" src="docs/screenshots/mobile.png" width="260"> |

## Contributing

Bug reports with steps to reproduce help most. Read [CONTRIBUTING.md](CONTRIBUTING.md) before
you write a feature, and report security problems through
[SECURITY.md](SECURITY.md), not an issue.

## License

[Apache 2.0](LICENSE). Public Sans is under the [SIL Open Font License](public/fonts/OFL.txt).
