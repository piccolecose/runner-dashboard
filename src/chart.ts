import { html } from "hono/html";
import { RANGES, type Point, type Range } from "./history.ts";
import { formatClock } from "./format.ts";

const WIDTH = 1000;
const HEIGHT = 240;

/** Busy runners against online runners over time, as two stepped series on one axis. */
export function renderCapacityChart(points: Point[], range: Range) {
  const known = points.filter((point) => point.online !== null);
  const { maximum, ticks } = niceScale(Math.max(1, ...known.map((point) => point.online ?? 0)));
  const y = (value: number) => HEIGHT - (value / maximum) * HEIGHT;
  const x = (index: number) => (index / points.length) * WIDTH;
  const last = known.at(-1);
  const labelsApart = last
    ? Math.abs(y(last.busy ?? 0) - y(last.online ?? 0)) > HEIGHT * 0.12
    : false;
  const description = `Busy and online runners over the last ${RANGES[range].label}.`;

  return html`<figure class="chart" data-chart>
    <div
      class="chart__plot"
      tabindex="0"
      role="img"
      aria-label="${description} Use the arrow keys to read values."
      data-points="${JSON.stringify(points)}"
    >
      <div class="chart__ticks" aria-hidden="true">
        ${ticks.map((tick) => html`<span style="--at: ${(tick / maximum) * 100}%">${tick}</span>`)}
      </div>
      <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" aria-hidden="true">
        ${ticks.map(
          (tick) =>
            html`<line class="chart__grid" x1="0" x2="${WIDTH}" y1="${y(tick)}" y2="${y(tick)}" />`,
        )}
        ${segments(points).map(
          (segment) => html`
            <path class="chart__area" d="${stepPath(segment, "busy", x, y, true)}" />
            <path
              class="chart__line chart__line--online"
              d="${stepPath(segment, "online", x, y)}"
            />
            <path class="chart__line chart__line--busy" d="${stepPath(segment, "busy", x, y)}" />
          `,
        )}
      </svg>
      ${
        last && labelsApart
          ? html`<span class="chart__end" style="--at: ${(1 - y(last.online!) / HEIGHT) * 100}%"
                >${last.online} online</span
              >
              <span class="chart__end" style="--at: ${(1 - y(last.busy!) / HEIGHT) * 100}%"
                >${last.busy} busy</span
              >`
          : ""
      }
      <div class="chart__crosshair" hidden></div>
      <div class="chart__tooltip" role="status" hidden></div>
    </div>
    <div class="chart__axis" aria-hidden="true">
      ${[0, 0.25, 0.5, 0.75, 1].map((share) => {
        const point = points[Math.min(points.length - 1, Math.round(share * points.length) - 1)];
        const time =
          share === 0 ? points[0]!.time - RANGES[range].milliseconds / points.length : point!.time;
        return html`<span>${share === 1 ? "Now" : formatClock(time)}</span>`;
      })}
    </div>
    ${
      known.length === 0
        ? html`<p class="chart__empty">
            Collecting data. The chart fills in while the dashboard runs.
          </p>`
        : ""
    }
    <details class="chart__table">
      <summary>Show as a table</summary>
      <table class="tt-table">
        <thead>
          <tr>
            <th scope="col">Until</th>
            <th scope="col" class="tt-num">Busy</th>
            <th scope="col" class="tt-num">Online</th>
          </tr>
        </thead>
        <tbody>
          ${known
            .slice()
            .reverse()
            .map(
              (point) =>
                html`<tr>
                  <td>${formatClock(point.time)}</td>
                  <td class="tt-num">${point.busy}</td>
                  <td class="tt-num">${point.online}</td>
                </tr>`,
            )}
        </tbody>
      </table>
    </details>
  </figure>`;
}

/** A small trend line with no axes, for the summary tiles. */
export function renderTrend(values: number[]) {
  if (values.length < 2) return "";
  const maximum = Math.max(1, ...values);
  const step = 100 / (values.length - 1);
  const path = values
    .map(
      (value, index) => `${index === 0 ? "M" : "L"}${index * step},${26 - (value / maximum) * 24}`,
    )
    .join(" ");
  return html`<svg class="trend" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
    <path d="${path}" />
  </svg>`;
}

/** Runs of consecutive points that have data. */
function segments(points: Point[]): { index: number; point: Point }[][] {
  const runs: { index: number; point: Point }[][] = [];
  let current: { index: number; point: Point }[] = [];
  points.forEach((point, index) => {
    if (point.online === null) {
      if (current.length) runs.push(current);
      current = [];
    } else current.push({ index, point });
  });
  if (current.length) runs.push(current);
  return runs;
}

function stepPath(
  segment: { index: number; point: Point }[],
  key: "busy" | "online",
  x: (index: number) => number,
  y: (value: number) => number,
  closed = false,
): string {
  const commands = segment.flatMap(({ index, point }, position) => {
    const top = y(point[key] ?? 0);
    const start = position === 0 ? `M${x(index)},${top}` : `V${top}`;
    return [start, `H${x(index + 1)}`];
  });
  if (closed) {
    commands.push(`V${HEIGHT}`, `H${x(segment[0]!.index)}`, "Z");
  }
  return commands.join(" ");
}

/** A tick spacing of 1, 2 or 5 times a power of ten, giving three to six ticks. */
export function niceScale(value: number): { maximum: number; ticks: number[] } {
  const target = Math.max(4, value * 1.1);
  const magnitude = 10 ** Math.floor(Math.log10(target / 4));
  const step = [1, 2, 5, 10]
    .map((factor) => factor * magnitude)
    .find((candidate) => target / candidate <= 5)!;
  const maximum = Math.ceil(target / step) * step;
  return { maximum, ticks: Array.from({ length: maximum / step + 1 }, (_, index) => index * step) };
}
