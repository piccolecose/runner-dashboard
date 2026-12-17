# Security

## Report a problem

Use [GitHub's private reporting](https://github.com/piccolecose/runner-dashboard/security/advisories/new).
Do not open a public issue.

You will get a reply within 3 days. Fixes for serious problems ship as soon as they are ready,
and the advisory names you unless you ask otherwise. There is no bug bounty.

## What to know before you run it

- The token needs the `repo` and `admin:org` scopes, which allow far more than reading. The
  dashboard only sends `GET` requests to `api.github.com`, and you can check that in
  `src/github.ts`. Keep the token out of shell history and version control.
- The page has no login. It listens on `127.0.0.1` by default. See
  [docs/deployment.md](docs/deployment.md) before you expose it.
- Names from GitHub are escaped before they reach the page, and a content security policy
  blocks scripts from anywhere but the dashboard itself.
