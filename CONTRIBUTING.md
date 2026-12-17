# Contributing

One person maintains this in spare time. Expect replies within a week, not a day. Some
pull requests will be turned down because of the upkeep they add, not their quality, and
you will be told so plainly.

## What helps most

1. Bug reports with steps to reproduce. Include the error code from the page, such as `E_SCAN_FAILED`.
2. Fixes to the docs.
3. Small bug fixes with a test.
4. Features, **after** an issue where we agree on them. This saves you a weekend on a pull
   request that doesn't fit.

Large refactors, dependency bumps with no reason, and style changes will be closed. The
formatter decides style.

## Set up

You need [mise](https://mise.jdx.dev), or Node 24 and pnpm 10.

```bash
mise install
pnpm install
hk install          # runs pnpm verify before each commit
cp .env.example .env
node --env-file=.env src/main.ts
```

Node runs the TypeScript files directly. There is no build step.

## Before you open a pull request

```bash
pnpm verify         # format check, lint, type check, tests
```

- Fixing a bug? Add a test that fails without the fix.
- Changed the page? Run `pnpm screenshots` and commit the new images. It needs Google Chrome,
  or `CHROME_PATH` pointing at Chromium.
- Colours, type and spacing come from `public/tokens.css` and `public/components.css`. Use
  their custom properties, not raw values.

## Layout

| Path | What it holds |
|---|---|
| `src/main.ts` | Start-up and the polling loop |
| `src/configuration.ts` | Reads and checks the environment |
| `src/github.ts` | GitHub client: pages, cached answers, rate limit |
| `src/inventory.ts` | Finds sources and runners, tracks status changes |
| `src/history.ts` | 24 hours of counts for the chart |
| `src/page.ts`, `src/chart.ts` | Server-rendered page |
| `public/dashboard.js` | Refresh, live filter, chart readout |
| `scripts/capture_screenshots.ts` | README screenshots from a made-up fleet |
