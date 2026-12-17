// Captures the README screenshots from a made-up fleet, so no real account is shown.
// Usage: pnpm screenshots   (needs Google Chrome, or set CHROME_PATH)
import { serve } from "@hono/node-server";
import { chromium } from "playwright-core";
import { History } from "../src/history.ts";
import { Inventory, type Runner, type RunnerStatus, type SourceRecord } from "../src/inventory.ts";
import { createServer } from "../src/server.ts";

const NOW = new Date("2026-06-03T15:42:00");
const HOUR = 60 * 60 * 1000;
const OUTPUT = new URL("../docs/screenshots/", import.meta.url).pathname;

let nextId = 100;
function runner(
  name: string,
  status: RunnerStatus,
  minutes: number | null,
  details: Partial<Runner> = {},
): Runner {
  return {
    id: nextId++,
    name,
    status,
    since: minutes === null ? null : new Date(NOW.getTime() - minutes * 60_000),
    operatingSystem: "Linux",
    architecture: "X64",
    version: "2.325.0",
    labels: [],
    ...details,
  };
}

function source(name: string, kind: SourceRecord["kind"], runners: Runner[]): SourceRecord {
  return {
    name,
    kind,
    runners,
    checkedAt: new Date(NOW.getTime() - 4000),
    error: null,
    denied: false,
    active: true,
  };
}

const mac = { operatingSystem: "macOS", architecture: "ARM64", labels: ["xcode-16"] };
const records = [
  source("northwind", "organization", [
    runner("build-fsn1-01", "busy", 6, { labels: ["docker"] }),
    runner("build-fsn1-02", "busy", 2, { labels: ["docker"] }),
    runner("build-fsn1-03", "idle", 14, { labels: ["docker"] }),
    runner("build-fsn1-04", "busy", 11, { labels: ["docker"] }),
    runner("build-fsn1-05", "idle", 47, { labels: ["docker"] }),
    runner("build-fsn1-06", "idle", 3, { labels: ["docker"] }),
    runner("gpu-hel1-01", "busy", 38, { labels: ["gpu", "cuda-12"] }),
    runner("gpu-hel1-02", "idle", 95, { labels: ["gpu", "cuda-12"] }),
  ]),
  source("northwind/ios-app", "repository", [
    runner("mac-mini-01", "busy", 9, mac),
    runner("mac-mini-02", "idle", 21, mac),
  ]),
  source("northwind/platform", "repository", [
    runner("arc-platform-7xk2p", "busy", 1, { labels: ["arc"], version: "2.325.0" }),
    runner("arc-platform-9qz4m", "idle", 5, { labels: ["arc"] }),
    runner("arc-platform-b2v8n", "idle", 5, { labels: ["arc"] }),
  ]),
  source("ada-lovelace/homelab", "repository", [
    runner("nas-01", "idle", null, { labels: ["storage"] }),
    runner("pi-garage", "offline", 186, { architecture: "ARM64", version: "2.317.0" }),
  ]),
  source("tidewater", "organization", [
    runner("ci-ams3-01", "idle", 32, { version: "2.324.0" }),
    runner("ci-ams3-02", "busy", 17),
    runner("ci-ams3-03", "idle", 32),
    runner("ci-ams3-04", "offline", 52, { version: "2.317.0" }),
  ]),
];

const inventory = new Inventory(
  { list: async () => [] },
  [],
  () => new Date(NOW.getTime() - 2 * 24 * HOUR),
);
for (const record of records) inventory.records.set(record.name, record);
inventory.scanCompletedAt = new Date(NOW.getTime() - 6 * 60_000);
inventory.releases = [
  { version: "2.325.0", publishedAt: new Date(NOW.getTime() - 9 * 24 * HOUR) },
  { version: "2.324.0", publishedAt: new Date(NOW.getTime() - 40 * 24 * HOUR) },
  { version: "2.317.0", publishedAt: new Date(NOW.getTime() - 120 * 24 * HOUR) },
];

// A working day: quiet overnight, busy from mid-morning. Deterministic, so screenshots
// only change when the page does.
const history = new History();
const current = inventory.counts();
const online = current.busy + current.idle;
for (let time = NOW.getTime() - 24 * HOUR; time < NOW.getTime() - 20 * 60_000; time += 60_000) {
  const hour = new Date(time).getHours() + new Date(time).getMinutes() / 60;
  const working = Math.max(0, Math.sin(((hour - 7) / 13) * Math.PI));
  const wobble = Math.sin(time / 7_000_000) * 1.5 + Math.sin(time / 1_300_000);
  const busy = Math.max(0, Math.min(online, Math.round(1 + working * 8 + wobble)));
  history.record(new Date(time), { busy, idle: online - busy, offline: current.offline });
}
// The last 20 minutes match the fleet above, so the chart and the tiles agree.
for (let time = NOW.getTime() - 20 * 60_000; time <= NOW.getTime(); time += 60_000) {
  history.record(new Date(time), current);
}

const app = createServer({
  inventory,
  history,
  client: { requestsRemaining: 4_871 },
  owners: ["northwind", "tidewater", "ada-lovelace"],
  refreshSeconds: 30,
  now: () => NOW,
});
const listener = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
await new Promise((resolve) => listener.once("listening", resolve));
const { port } = listener.address() as { port: number };

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
});
const shots = [
  { name: "dashboard-light.png", scheme: "light", width: 1440, height: 1100, path: "/" },
  { name: "dashboard-dark.png", scheme: "dark", width: 1440, height: 1100, path: "/" },
  {
    name: "busy-filter.png",
    scheme: "light",
    width: 1440,
    height: 1100,
    path: "/?status=busy&range=24h",
  },
  { name: "mobile.png", scheme: "light", width: 390, height: 1500, path: "/" },
] as const;
for (const shot of shots) {
  const page = await browser.newPage({
    viewport: { width: shot.width, height: shot.height },
    deviceScaleFactor: 2,
    colorScheme: shot.scheme,
    timezoneId: "Europe/London",
  });
  await page.goto(`http://127.0.0.1:${port}${shot.path}`);
  await page.evaluate(() => document.fonts.ready);
  if (shot.name === "busy-filter.png") {
    const plot = page.locator(".chart__plot");
    const box = (await plot.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.62, box.y + box.height / 2);
  }
  await page.screenshot({ path: `${OUTPUT}${shot.name}`, fullPage: shot.name === "mobile.png" });
  await page.close();
  console.log(`wrote docs/screenshots/${shot.name}`);
}
await browser.close();
listener.close();
