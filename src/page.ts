import { html } from "hono/html";
import type { Inventory, Runner, RunnerStatus, SourceRecord } from "./inventory.ts";

const STATUSES: Record<RunnerStatus, { label: string; style: string }> = {
  busy: { label: "Busy", style: "warning" },
  idle: { label: "Idle", style: "success" },
  offline: { label: "Offline", style: "danger" },
};

export type PageInput = {
  inventory: Inventory;
  filter: RunnerStatus | null;
  requestsRemaining: number | null;
  now: Date;
};

export function parseFilter(value: string | undefined): RunnerStatus | null {
  return value !== undefined && Object.hasOwn(STATUSES, value) ? (value as RunnerStatus) : null;
}

export function renderPage(input: PageInput) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <meta
          name="description"
          content="The status of every self-hosted GitHub Actions runner you administer."
        />
        <title>Runners: actions runner dashboard</title>
        <link rel="icon" href="data:," />
        <link rel="stylesheet" href="/tokens.css" />
        <link rel="stylesheet" href="/components.css" />
        <link rel="stylesheet" href="/dashboard.css" />
        <script src="/refresh.js" defer></script>
      </head>
      <body>
        <a class="tt-skip" href="#main">Skip to content</a>
        <header class="tt-topbar">
          <a class="tt-mark" href="/">
            <span class="tt-mark__glyph" aria-hidden="true">&#x26A1;&#xFE0E;</span>
            <span>actions runner dashboard</span>
          </a>
        </header>
        <div class="page">
          <div id="connection-lost" class="tt-callout tt-callout--danger" role="alert" hidden>
            <div>
              <strong>The dashboard server is not answering.</strong>
              The statuses below are out of date. Check that the server is running. This page
              retries every 10 seconds. <code>E_SERVER_UNREACHABLE</code>
            </div>
          </div>
          <main id="main">${renderContent(input)}</main>
        </div>
      </body>
    </html>`;
}

function renderContent({ inventory, filter, requestsRemaining, now }: PageInput) {
  const records = [...inventory.records.values()];
  const rows = records
    .flatMap((record) => record.runners.map((runner) => ({ record, runner })))
    .sort((a, b) => compare(a.record.name, b.record.name) || compare(a.runner.name, b.runner.name));
  const visible = filter ? rows.filter(({ runner }) => runner.status === filter) : rows;
  const count = (status: RunnerStatus) =>
    rows.filter(({ runner }) => runner.status === status).length;
  const scanned = inventory.scanCompletedAt !== null;
  const scanning = !scanned && !inventory.scanError;

  return html`
    <h1>Runners</h1>
    ${renderProblems(inventory, records, now)}
    <nav class="tt-grid summary" aria-label="Filter by status">
      ${renderSummary("All", rows.length, "/", filter === null)}
      ${(Object.keys(STATUSES) as RunnerStatus[]).map((status) =>
        renderSummary(
          STATUSES[status].label,
          count(status),
          `/?status=${status}`,
          filter === status,
        ),
      )}
    </nav>
    ${visible.length > 0 ? renderTable(visible) : scanned || scanning ? renderEmpty(filter, scanning) : ""}
    <p class="footnote">${renderFootnote(inventory, records, requestsRemaining, now, scanning)}</p>
  `;
}

function renderSummary(label: string, count: number, href: string, current: boolean) {
  return html`<a class="tt-card" href="${href}" ${current ? html`aria-current="true"` : ""}>
    <span class="tt-card__title">${label}</span>
    <span class="tt-card__value">${count}</span>
  </a>`;
}

function renderTable(rows: { record: SourceRecord; runner: Runner }[]) {
  return html`<div class="tt-table-wrap" tabindex="0" role="region" aria-label="Runner list">
    <table class="tt-table">
      <thead>
        <tr>
          <th scope="col">Runner</th>
          <th scope="col">Status</th>
          <th scope="col">Registered to</th>
          <th scope="col">System</th>
          <th scope="col">Version</th>
          <th scope="col">Labels</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(
          ({ record, runner }) =>
            html`<tr>
              <td><a href="${settingsAddress(record, runner)}">${runner.name}</a></td>
              <td>
                <span class="tt-status tt-status--${STATUSES[runner.status].style}"
                  >${STATUSES[runner.status].label}</span
                >
              </td>
              <td>${record.name}</td>
              <td>${runner.operatingSystem}</td>
              <td class="tt-numeric">${runner.version ?? "Not reported"}</td>
              <td>${runner.labels.join(", ")}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`;
}

function renderEmpty(filter: RunnerStatus | null, scanning: boolean) {
  if (scanning) {
    return html`<div class="tt-empty">
      <h2>Looking for runners</h2>
      <p>
        The first scan checks every repository and organization. Runners appear as it finds them.
      </p>
    </div>`;
  }
  if (filter) {
    return html`<div class="tt-empty">
      <h2>No ${filter} runners</h2>
      <p><a href="/">Show all runners</a></p>
    </div>`;
  }
  return html`<div class="tt-empty">
    <h2>No runners found</h2>
    <p>
      Register a self-hosted runner with a repository or organization that this token administers.
      It appears here after the next scan.
    </p>
  </div>`;
}

function renderProblems(inventory: Inventory, records: SourceRecord[], now: Date) {
  const failed = records.filter((record) => record.error && !(record.denied && !record.active));
  return html`
    ${
      inventory.scanError
        ? html`<div class="tt-callout tt-callout--danger" role="status">
            <div>
              <strong>The scan for runners failed.</strong>
              ${inventory.scanError} The dashboard will try again. <code>E_SCAN_FAILED</code>
            </div>
          </div>`
        : ""
    }
    ${
      failed.length > 0
        ? html`<div class="tt-callout tt-callout--warning" role="status">
            <div>
              <strong>Some statuses could not be updated.</strong>
              The dashboard will try again. <code>E_SOURCE_UNREADABLE</code>
              <ul>
                ${failed
                  .slice(0, 5)
                  .map(
                    (record) =>
                      html`<li>
                        ${record.name}: ${record.error}
                        ${
                          record.checkedAt
                            ? html`Its runners are shown as they were ${age(record.checkedAt, now)}.`
                            : "It has not been checked yet."
                        }
                      </li>`,
                  )}
                ${failed.length > 5 ? html`<li>${failed.length - 5} more</li>` : ""}
              </ul>
            </div>
          </div>`
        : ""
    }
  `;
}

function renderFootnote(
  inventory: Inventory,
  records: SourceRecord[],
  requestsRemaining: number | null,
  now: Date,
  scanning: boolean,
) {
  const checked = records.filter((record) => record.checkedAt || record.error).length;
  const denied = records.filter((record) => record.denied).map((record) => record.name);
  const latest = Math.max(
    0,
    ...records.filter((record) => record.active).map((record) => record.checkedAt?.getTime() ?? 0),
  );
  return html`
    ${latest > 0 ? html`Status updated ${age(new Date(latest), now)}.` : ""}
    ${
      scanning
        ? html`First scan: ${checked} of ${records.length} repositories and organizations checked.`
        : inventory.scanCompletedAt
          ? html`Scanned ${records.length} repositories and organizations
            ${age(inventory.scanCompletedAt, now)}.`
          : ""
    }
    ${requestsRemaining === null ? "" : html`${requestsRemaining} GitHub requests left this hour.`}
    ${
      denied.length > 0
        ? html`This token may not read runners in:
          ${denied.slice(0, 10).join(", ")}${
            denied.length > 10 ? ` and ${denied.length - 10} more` : ""
          }.`
        : ""
    }
  `;
}

function settingsAddress(record: SourceRecord, runner: Runner): string {
  const path = record.kind === "organization" ? `organizations/${record.name}` : record.name;
  return `https://github.com/${path}/settings/actions/runners/${runner.id}`;
}

function age(time: Date, now: Date): string {
  const seconds = Math.max(0, Math.round((now.getTime() - time.getTime()) / 1000));
  if (seconds < 90) return `${seconds} seconds ago`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes} minutes ago` : `${Math.round(minutes / 60)} hours ago`;
}

function compare(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
}
