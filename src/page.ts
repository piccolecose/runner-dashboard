import { html } from "hono/html";
import { renderCapacityChart, renderTrend } from "./chart.ts";
import { formatAge, formatCount, formatDuration } from "./format.ts";
import { RANGES, type History, type Range } from "./history.ts";
import {
  versionStanding,
  ownerOf,
  type Inventory,
  type Runner,
  type RunnerStatus,
  type SourceRecord,
  type VersionStanding,
} from "./inventory.ts";

const STATUS_LABELS: Record<RunnerStatus, string> = {
  busy: "Busy",
  idle: "Idle",
  offline: "Offline",
};
const STATUS_ORDER: RunnerStatus[] = ["busy", "idle", "offline"];

export type View = { status: RunnerStatus | null; search: string; range: Range };

export type PageInput = {
  inventory: Inventory;
  history: History;
  view: View;
  owners: string[];
  refreshSeconds: number;
  requestsRemaining: number | null;
  now: Date;
};

type Row = { record: SourceRecord; runner: Runner };

export function parseView(query: Record<string, string | undefined>): View {
  const status = query.status;
  const range = query.range;
  return {
    status:
      status !== undefined && Object.hasOwn(STATUS_LABELS, status)
        ? (status as RunnerStatus)
        : null,
    search: (query.q ?? "").trim().slice(0, 100),
    range: range !== undefined && Object.hasOwn(RANGES, range) ? (range as Range) : "6h",
  };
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
          content="Every self-hosted GitHub Actions runner you administer, and what each one is doing."
        />
        <title>${pageTitle(input.inventory)}</title>
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link
          rel="preload"
          href="/fonts/public-sans-latin.woff2"
          as="font"
          type="font/woff2"
          crossorigin
        />
        <link rel="stylesheet" href="/tokens.css" />
        <link rel="stylesheet" href="/components.css" />
        <link rel="stylesheet" href="/dashboard.css" />
        <script src="/dashboard.js" defer></script>
      </head>
      <body data-refresh-seconds="${input.refreshSeconds}">
        <a class="tt-skip" href="#main">Skip to content</a>
        <header class="masthead">
          <a class="tt-mark" href="/">
            <span class="tt-mark__glyph" aria-hidden="true">&#x26A1;&#xFE0E;</span>
            <span>runner dashboard</span>
          </a>
          <p class="masthead__scope">
            ${input.owners.length > 0 ? html`Watching ${input.owners.join(", ")}` : "Watching every owner"}
          </p>
          <div id="masthead-status" class="masthead__status">${renderLiveStatus(input)}</div>
        </header>
        <div id="connection-lost" class="tt-callout tt-callout--danger banner" role="alert" hidden>
          <div>
            <strong>The dashboard server is not answering.</strong>
            The figures below are out of date. Check that the server is running. This page tries
            again every 10 seconds. <code>E_SERVER_UNREACHABLE</code>
          </div>
        </div>
        <main id="main">${renderContent(input)}</main>
      </body>
    </html>`;
}

function pageTitle(inventory: Inventory): string {
  const { busy, idle, offline } = inventory.counts();
  if (busy + idle + offline === 0) return "Runners: runner dashboard";
  return `${busy} busy, ${idle} idle${offline ? `, ${offline} offline` : ""}: runner dashboard`;
}

function renderLiveStatus({ inventory, refreshSeconds, requestsRemaining, now }: PageInput) {
  const latest = Math.max(
    0,
    ...[...inventory.records.values()]
      .filter((record) => record.active)
      .map((record) => record.checkedAt?.getTime() ?? 0),
  );
  const stale = latest === 0 || now.getTime() - latest > refreshSeconds * 3000;
  return html`
    <span class="pulse ${stale ? "pulse--stale" : ""}">
      ${stale ? "Waiting for GitHub" : html`Live <span class="muted">updated ${formatAge(new Date(latest), now)}</span>`}
    </span>
    ${
      requestsRemaining === null
        ? ""
        : html`<span
            class="budget"
            title="GitHub allows 5,000 requests an hour. Unchanged answers are free."
          >
            <span class="budget__bar" aria-hidden="true"
              ><span style="--share: ${Math.min(100, (requestsRemaining / 5000) * 100)}%"></span
            ></span>
            ${formatCount(requestsRemaining)} API requests left
          </span>`
    }
  `;
}

function renderContent(input: PageInput) {
  const { inventory, view } = input;
  const rows = [...inventory.records.values()]
    .flatMap((record) => record.runners.map((runner) => ({ record, runner })))
    .sort((a, b) => compare(a.record.name, b.record.name) || compare(a.runner.name, b.runner.name));
  const scanning = !inventory.scanCompletedAt && !inventory.scanError;

  return html`
    <h1 class="visually-hidden">Runners</h1>
    ${renderProblems(input)} ${scanning ? renderScanProgress(inventory) : ""}
    ${renderSummary(input)}
    <div class="overview">
      <section class="panel" aria-labelledby="capacity-heading">
        <div class="panel__head">
          <div>
            <h2 id="capacity-heading">Capacity</h2>
            <p class="panel__note">
              <span class="key key--busy" aria-hidden="true"></span>Busy
              <span class="key key--online" aria-hidden="true"></span>Online · highest count in each
              interval
            </p>
          </div>
          <nav class="segmented" aria-label="Time range">
            ${(Object.keys(RANGES) as Range[]).map(
              (range) =>
                html`<a
                  href="${address({ ...view, range })}"
                  ${view.range === range ? html`aria-current="true"` : ""}
                  >${range}</a
                >`,
            )}
          </nav>
        </div>
        ${renderCapacityChart(input.history.points(view.range, input.now), view.range)}
      </section>
      <section class="panel" aria-labelledby="fleet-heading">
        <div class="panel__head">
          <div>
            <h2 id="fleet-heading">Fleet</h2>
            <p class="panel__note legend">
              ${STATUS_ORDER.map(
                (status) =>
                  html`<span
                    ><span class="node node--${status} node--key" aria-hidden="true"></span
                    >${STATUS_LABELS[status]}</span
                  >`,
              )}
              · one square per runner
            </p>
          </div>
        </div>
        ${renderFleet(rows, input.now, inventory.startedAt)}
      </section>
    </div>
    <section class="panel" aria-labelledby="runners-heading">
      <div class="panel__head">
        <h2 id="runners-heading">Runners</h2>
        ${renderFilters(rows, view)}
      </div>
      ${renderTable(filterRows(rows, view), rows.length, input)}
    </section>
    <p class="footnote">${renderFootnote(input)}</p>
  `;
}

function renderSummary({ inventory, history, view, now }: PageInput) {
  const counts = inventory.counts();
  const online = counts.busy + counts.idle;
  const total = online + counts.offline;
  // Trends cover the chart's range, so the tiles and the chart tell the same story.
  const recent = history
    .points(view.range, now)
    .filter((point) => point.online !== null)
    .map((point) => ({ busy: point.busy!, online: point.online! }));
  const share = online ? Math.round((counts.busy / online) * 100) : 0;
  const tile = (
    label: string,
    value: number,
    detail: string,
    trend: number[],
    status?: RunnerStatus,
  ) =>
    html`<div class="tile">
      <p class="tile__label">
        ${status ? html`<span class="glyph glyph--${status}" aria-hidden="true"></span>` : ""}${label}
      </p>
      <p class="tile__value">${formatCount(value)}</p>
      <p class="tile__detail">${detail}</p>
      ${renderTrend(trend)}
    </div>`;
  return html`<section class="tiles" aria-label="Summary">
    ${tile(
      "Online",
      online,
      total ? `of ${formatCount(total)} registered` : "None registered yet",
      recent.map((sample) => sample.online),
    )}
    ${tile(
      "Busy",
      counts.busy,
      online ? `${share}% of online runners` : "No runners online",
      recent.map((sample) => sample.busy),
      "busy",
    )}
    ${tile(
      "Idle",
      counts.idle,
      "Ready for a job",
      recent.map((sample) => sample.online - sample.busy),
      "idle",
    )}
    ${tile(
      "Offline",
      counts.offline,
      counts.offline ? "Not connected to GitHub" : "All runners connected",
      [],
      "offline",
    )}
  </section>`;
}

function renderFleet(rows: Row[], now: Date, startedAt: Date) {
  if (rows.length === 0) return html`<p class="panel__empty">No runners yet.</p>`;
  const owners = new Map<string, Row[]>();
  for (const row of rows) {
    const owner = ownerOf(row.record.name);
    owners.set(owner, [...(owners.get(owner) ?? []), row]);
  }
  return html`<div class="fleet">
    ${[...owners].map(
      ([owner, ownerRows]) =>
        html`<div class="fleet__group">
          <p class="fleet__owner">
            <span>${owner}</span>
            <span class="muted"
              >${ownerRows.length} ·
              ${ownerRows.filter((row) => row.runner.status === "busy").length} busy</span
            >
          </p>
          <ul class="fleet__nodes">
            ${ownerRows.map(({ record, runner }) => {
              const label = `${runner.name}, ${STATUS_LABELS[runner.status].toLowerCase()} for ${stateAge(runner, now, startedAt)}, registered to ${record.name}`;
              return html`<li>
                <a
                  class="node node--${runner.status}"
                  href="#runner-${runner.id}"
                  title="${label}"
                  aria-label="${label}"
                ></a>
              </li>`;
            })}
          </ul>
        </div>`,
    )}
  </div>`;
}

function renderFilters(rows: Row[], view: View) {
  const count = (status: RunnerStatus | null) => filterRows(rows, { ...view, status }).length;
  return html`<div class="filters">
    <form method="get" action="/" class="search" role="search">
      <label class="visually-hidden" for="search">Filter runners</label>
      <input
        id="search"
        class="tt-input"
        type="search"
        name="q"
        value="${view.search}"
        placeholder="Filter by name, owner or label"
        autocomplete="off"
      />
      ${view.status ? html`<input type="hidden" name="status" value="${view.status}" />` : ""}
      ${view.range !== "6h" ? html`<input type="hidden" name="range" value="${view.range}" />` : ""}
    </form>
    <nav class="segmented" aria-label="Filter by status">
      ${[null, ...STATUS_ORDER].map(
        (status) =>
          html`<a
            href="${address({ ...view, status })}"
            ${view.status === status ? html`aria-current="true"` : ""}
          >
            ${status ? STATUS_LABELS[status] : "All"} <span class="count">${count(status)}</span>
          </a>`,
      )}
    </nav>
  </div>`;
}

function renderTable(rows: Row[], total: number, input: PageInput) {
  const { inventory, view, now } = input;
  if (rows.length === 0) return renderEmpty(total, view, inventory);
  return html`<div
    class="tt-table-wrap table-wrap"
    tabindex="0"
    role="region"
    aria-label="Runner list"
  >
    <table class="tt-table runners">
      <thead>
        <tr>
          <th scope="col">Runner</th>
          <th scope="col">Status</th>
          <th scope="col" class="tt-num">For</th>
          <th scope="col">Registered to</th>
          <th scope="col">System</th>
          <th scope="col">Version</th>
          <th scope="col">Labels</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(({ record, runner }) => {
          const standing = versionStanding(runner.version, inventory.releases, now);
          return html`<tr id="runner-${runner.id}">
            <td class="runners__name">
              <a
                href="${settingsAddress(record, runner)}"
                title="Open the runner's settings on GitHub"
                >${runner.name}</a
              >
            </td>
            <td>
              <span class="status status--${runner.status}">
                <span class="glyph glyph--${runner.status}" aria-hidden="true"></span
                >${STATUS_LABELS[runner.status]}
              </span>
            </td>
            <td class="tt-num">${stateAge(runner, now, inventory.startedAt)}</td>
            <td>
              <span class="source">${record.name}</span>
              <span class="muted"
                >${record.kind === "organization" ? "organization" : "repository"}</span
              >
            </td>
            <td>${[runner.operatingSystem, runner.architecture].filter(Boolean).join(" · ")}</td>
            <td class="tt-numeric">
              ${runner.version ?? html`<span class="muted">Not reported</span>`}
              ${renderStanding(standing, inventory.releases[0]?.version)}
            </td>
            <td>
              <span class="chips"
                >${runner.labels.map((label) => html`<span class="chip">${label}</span>`)}</span
              >
            </td>
          </tr>`;
        })}
      </tbody>
    </table>
  </div>`;
}

function renderStanding(standing: VersionStanding, latest: string | undefined) {
  if (standing === "current") return "";
  if (standing === "behind") {
    return html`<span
      class="tt-badge flag flag--quiet"
      title="Release ${latest} is out. Runners update themselves before their next job."
      >Update available</span
    >`;
  }
  return html`<span
    class="tt-badge flag"
    title="A newer release came out over 30 days ago, so GitHub no longer sends this runner jobs. Update it to ${latest}."
    >Jobs blocked</span
  >`;
}

function renderEmpty(total: number, view: View, inventory: Inventory) {
  if (total > 0) {
    return html`<div class="tt-empty">
      <h3>No runners match</h3>
      <p><a href="${address({ ...view, status: null, search: "" })}">Clear the filters</a></p>
    </div>`;
  }
  if (!inventory.scanCompletedAt) return "";
  return html`<div class="tt-empty">
    <h3>No runners found</h3>
    <p>
      Register a self-hosted runner with a repository or organization that this token administers.
      It appears here after the next scan.
    </p>
  </div>`;
}

function renderScanProgress(inventory: Inventory) {
  const records = [...inventory.records.values()];
  const checked = records.filter((record) => record.checkedAt || record.error).length;
  return html`<div class="tt-callout tt-callout--tip banner" role="status">
    <div>
      <strong>Looking for runners.</strong>
      ${
        records.length
          ? `Checked ${formatCount(checked)} of ${formatCount(records.length)} repositories and organizations. Runners appear as they are found.`
          : "Listing the repositories and organizations this token administers."
      }
    </div>
  </div>`;
}

function renderProblems({ inventory, now }: PageInput) {
  const failed = [...inventory.records.values()].filter(
    (record) => record.error && !(record.denied && !record.active),
  );
  return html`
    ${
      inventory.scanError
        ? html`<div class="tt-callout tt-callout--danger banner" role="status">
            <div>
              <strong>The scan for runners failed.</strong>
              ${inventory.scanError} The dashboard tries again at the next refresh.
              <code>E_SCAN_FAILED</code>
            </div>
          </div>`
        : ""
    }
    ${
      failed.length > 0
        ? html`<div class="tt-callout tt-callout--warning banner" role="status">
            <div>
              <strong>Some statuses could not be updated.</strong>
              The dashboard tries again at the next refresh. <code>E_SOURCE_UNREADABLE</code>
              <ul>
                ${failed
                  .slice(0, 5)
                  .map(
                    (record) =>
                      html`<li>
                        ${record.name}: ${record.error}
                        ${
                          record.checkedAt
                            ? html`Its runners are shown as they were
                              ${formatAge(record.checkedAt, now)}.`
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

function renderFootnote({ inventory, now }: PageInput) {
  const records = [...inventory.records.values()];
  const denied = records.filter((record) => record.denied).map((record) => record.name);
  return html`
    ${
      inventory.scanCompletedAt
        ? html`Scanned ${formatCount(records.length)} repositories and organizations
          ${formatAge(inventory.scanCompletedAt, now)}.`
        : ""
    }
    ${inventory.releases[0] ? html`Latest runner release: ${inventory.releases[0].version}.` : ""}
    Running for ${formatDuration(now.getTime() - inventory.startedAt.getTime())}.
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

function filterRows(rows: Row[], view: View): Row[] {
  const search = view.search.toLowerCase();
  return rows.filter(
    ({ record, runner }) =>
      (!view.status || runner.status === view.status) &&
      (!search ||
        [runner.name, record.name, ...runner.labels].some((text) =>
          text.toLowerCase().includes(search),
        )),
  );
}

/** How long the runner has had its status. Before the first change, a lower bound. */
function stateAge(runner: Runner, now: Date, startedAt: Date): string {
  if (runner.since) return formatDuration(now.getTime() - runner.since.getTime());
  return `over ${formatDuration(now.getTime() - startedAt.getTime())}`;
}

function address(view: View): string {
  const query = new URLSearchParams();
  if (view.status) query.set("status", view.status);
  if (view.search) query.set("q", view.search);
  if (view.range !== "6h") query.set("range", view.range);
  const text = query.toString();
  return text ? `/?${text}` : "/";
}

function settingsAddress(record: SourceRecord, runner: Runner): string {
  const path = record.kind === "organization" ? `organizations/${record.name}` : record.name;
  return `https://github.com/${path}/settings/actions/runners/${runner.id}`;
}

function compare(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
}
