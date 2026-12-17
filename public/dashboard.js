// Keeps the page current and adds the chart readout. The page works without it.
const INTERVAL_MILLISECONDS = 10_000;
const SEARCH_DELAY_MILLISECONDS = 250;
const main = document.getElementById("main");
const status = document.getElementById("masthead-status");
const connectionLost = document.getElementById("connection-lost");
let chartIndex = null;

async function refresh() {
  // Leave the page alone while the reader is selecting text to copy.
  if (!getSelection().isCollapsed) return;

  const response = await fetch(location.href, {
    signal: AbortSignal.timeout(INTERVAL_MILLISECONDS),
  });
  if (!response.ok) throw new Error(`The server answered with status ${response.status}.`);
  const fresh = new DOMParser().parseFromString(await response.text(), "text/html");

  const active = document.activeElement;
  const focus = main.contains(active)
    ? { id: active.id, href: active.href, value: active.value, caret: active.selectionStart }
    : null;
  const scroll = main.querySelector(".table-wrap")?.scrollLeft ?? 0;

  main.replaceChildren(...fresh.getElementById("main").childNodes);
  status.replaceChildren(...fresh.getElementById("masthead-status").childNodes);
  document.title = fresh.title;

  const table = main.querySelector(".table-wrap");
  if (table) table.scrollLeft = scroll;
  if (focus) restoreFocus(focus);
  if (chartIndex !== null) showReadout(chartIndex);
}

function restoreFocus({ id, href, value, caret }) {
  const target = id
    ? document.getElementById(id)
    : [...main.querySelectorAll("a, [tabindex]")].find((element) => href && element.href === href);
  if (!target) return;
  target.focus();
  if (target.id === "search") {
    // Keep what the reader typed while the request was in flight.
    target.value = value;
    target.setSelectionRange(caret, caret);
  }
}

async function repeat() {
  try {
    await refresh();
    connectionLost.hidden = true;
  } catch (error) {
    console.error(error);
    connectionLost.hidden = false;
  }
  setTimeout(repeat, INTERVAL_MILLISECONDS);
}

// Filter as the reader types, without a full page load.
let searchTimer;
main.addEventListener("input", (event) => {
  if (event.target.id !== "search") return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const address = new URL(location.href);
    if (event.target.value.trim()) address.searchParams.set("q", event.target.value.trim());
    else address.searchParams.delete("q");
    history.replaceState(null, "", address);
    refresh().catch((error) => console.error(error));
  }, SEARCH_DELAY_MILLISECONDS);
});

// Chart readout: a crosshair that snaps to the nearest interval, by pointer or arrow keys.
function chartParts() {
  const plot = main.querySelector(".chart__plot");
  if (!plot) return null;
  return {
    plot,
    points: JSON.parse(plot.dataset.points),
    crosshair: plot.querySelector(".chart__crosshair"),
    tooltip: plot.querySelector(".chart__tooltip"),
  };
}

function showReadout(index) {
  const parts = chartParts();
  if (!parts) return;
  const { plot, points, crosshair, tooltip } = parts;
  chartIndex = Math.max(0, Math.min(points.length - 1, index));
  const point = points[chartIndex];
  const share = (chartIndex + 0.5) / points.length;
  crosshair.style.left = `${share * 100}%`;
  crosshair.hidden = false;

  const time = new Date(point.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  tooltip.replaceChildren(line("", time, "muted"));
  if (point.online === null) {
    tooltip.append(line("", "No data. The dashboard was not running.", "muted"));
  } else {
    tooltip.append(line("busy", point.busy, "Busy"), line("online", point.online, "Online"));
    const used = point.online ? Math.round((point.busy / point.online) * 100) : 0;
    tooltip.append(line("", `${used}% in use`, "muted"));
  }
  tooltip.hidden = false;
  const width = plot.clientWidth;
  const left = share * width;
  tooltip.style.left = `${left + tooltip.offsetWidth + 16 > width ? left - tooltip.offsetWidth - 12 : left + 12}px`;
}

function line(series, value, label) {
  const row = document.createElement("p");
  if (series) {
    const key = document.createElement("span");
    key.className = `key key--${series}`;
    const number = document.createElement("strong");
    number.textContent = value;
    row.append(key, number, document.createTextNode(label));
  } else {
    row.className = label;
    row.textContent = value;
  }
  return row;
}

function hideReadout() {
  chartIndex = null;
  const parts = chartParts();
  if (!parts) return;
  parts.crosshair.hidden = true;
  parts.tooltip.hidden = true;
}

main.addEventListener("pointermove", (event) => {
  const plot = event.target.closest?.(".chart__plot");
  if (!plot) return;
  const box = plot.getBoundingClientRect();
  const count = JSON.parse(plot.dataset.points).length;
  showReadout(Math.floor(((event.clientX - box.left) / box.width) * count));
});
main.addEventListener(
  "pointerleave",
  (event) => {
    if (event.target.classList?.contains("chart__plot")) hideReadout();
  },
  true,
);
main.addEventListener("focusout", (event) => {
  if (event.target.classList?.contains("chart__plot")) hideReadout();
});
main.addEventListener("keydown", (event) => {
  if (!event.target.classList?.contains("chart__plot")) return;
  const parts = chartParts();
  const last = parts.points.length - 1;
  const moves = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };
  if (!(event.key in moves)) return;
  event.preventDefault();
  const step = moves[event.key];
  showReadout(Number.isFinite(step) ? (chartIndex ?? last) + step : step < 0 ? 0 : last);
});

setTimeout(repeat, INTERVAL_MILLISECONDS);
