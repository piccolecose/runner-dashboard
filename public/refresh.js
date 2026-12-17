// Replaces the page content with a fresh copy from the server.
const INTERVAL_MILLISECONDS = 10_000;
const main = document.getElementById("main");
const connectionLost = document.getElementById("connection-lost");

async function refresh() {
  // Leave the page alone while the reader is selecting text to copy.
  if (document.hidden || !getSelection().isCollapsed) return;

  const response = await fetch(location.href, {
    signal: AbortSignal.timeout(INTERVAL_MILLISECONDS),
  });
  if (!response.ok) throw new Error(`The server answered with status ${response.status}.`);
  const fresh = new DOMParser().parseFromString(await response.text(), "text/html");

  const table = main.querySelector(".tt-table-wrap");
  const scrollLeft = table?.scrollLeft ?? 0;
  const focusedLink = main.contains(document.activeElement) ? document.activeElement.href : null;
  main.replaceChildren(...fresh.getElementById("main").childNodes);

  const freshTable = main.querySelector(".tt-table-wrap");
  if (freshTable) freshTable.scrollLeft = scrollLeft;
  if (focusedLink) {
    [...main.querySelectorAll("a")].find((link) => link.href === focusedLink)?.focus();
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

setTimeout(repeat, INTERVAL_MILLISECONDS);
