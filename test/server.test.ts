import assert from "node:assert/strict";
import { test } from "node:test";
import { History } from "../src/history.ts";
import { Inventory, type Runner, type SourceRecord } from "../src/inventory.ts";
import { createServer } from "../src/server.ts";

const NOW = new Date("2026-01-01T12:00:00Z");
const client = { list: async () => [] };

function serverWith(...records: Partial<SourceRecord>[]) {
  const inventory = new Inventory(client, [], () => NOW);
  inventory.scanCompletedAt = NOW;
  inventory.releases = [
    { version: "2.300.0", publishedAt: new Date("2025-11-01T00:00:00Z") },
    { version: "2.299.0", publishedAt: new Date("2025-10-01T00:00:00Z") },
  ];
  for (const record of records) {
    const complete: SourceRecord = {
      name: "josh/site",
      kind: "repository",
      runners: [],
      checkedAt: NOW,
      error: null,
      denied: false,
      active: true,
      ...record,
    };
    inventory.records.set(complete.name, complete);
  }
  return serverFor(inventory);
}

function serverFor(inventory: Inventory) {
  return createServer({
    inventory,
    history: new History(),
    client: { requestsRemaining: 4000 },
    owners: [],
    refreshSeconds: 30,
    now: () => NOW,
  });
}

const runner = (name: string, status: Runner["status"], details: Partial<Runner> = {}): Runner => ({
  id: 7,
  name,
  status,
  since: null,
  operatingSystem: "Linux",
  architecture: "X64",
  version: "2.300.0",
  labels: [],
  ...details,
});

const read = async (server: ReturnType<typeof serverFor>, path: string) =>
  (await server.request(path)).text();

test("lists runners and links to their settings on GitHub", async () => {
  const page = await read(
    serverWith(
      { runners: [runner("alpha", "idle")] },
      { name: "acme", kind: "organization", runners: [runner("beta", "busy")] },
    ),
    "/",
  );
  assert.match(page, /github\.com\/josh\/site\/settings\/actions\/runners\/7/);
  assert.match(page, /github\.com\/organizations\/acme\/settings\/actions\/runners\/7/);
  assert.match(page, /<title>1 busy, 1 idle: runner dashboard<\/title>/);
});

test("filters by status and by search, and ignores an unknown filter", async () => {
  const server = serverWith({
    runners: [runner("alpha", "idle"), runner("beta", "busy", { id: 8, labels: ["gpu"] })],
  });
  const rows = (page: string) =>
    [...page.matchAll(/<tr id="runner-(\d+)"/g)].map((match) => match[1]);
  assert.deepEqual(rows(await read(server, "/?status=busy")), ["8"]);
  assert.deepEqual(rows(await read(server, "/?q=GPU")), ["8"]);
  assert.deepEqual(rows(await read(server, "/?status=toString&range=toString")), ["7", "8"]);
});

test("flags an outdated runner and says how long a status has lasted", async () => {
  const page = await read(
    serverWith({
      runners: [
        runner("alpha", "busy", { version: "2.299.0", since: new Date("2026-01-01T11:48:00Z") }),
      ],
    }),
    "/",
  );
  assert.match(page, /Jobs blocked/);
  assert.match(page, />12m</);
});

test("escapes names that come from GitHub", async () => {
  const page = await read(serverWith({ runners: [runner("<script>x</script>", "idle")] }), "/");
  assert.ok(!page.includes("<script>x"));
});

test("says when a status is out of date", async () => {
  const page = await read(
    serverWith({
      runners: [runner("alpha", "idle")],
      error: "GitHub answered with status 502.",
      checkedAt: new Date("2026-01-01T11:50:00Z"),
    }),
    "/",
  );
  assert.match(page, /status 502/);
  assert.match(page, /10 minutes ago/);
});

test("does not claim there are no runners when no scan has succeeded", async () => {
  const inventory = new Inventory(client);
  inventory.scanError = "GitHub rejected the token.";
  const page = await read(serverFor(inventory), "/");
  assert.match(page, /GitHub rejected the token/);
  assert.doesNotMatch(page, /No runners found/);
});

test("serves runners as JSON, static files, and a health check", async () => {
  const server = serverWith({ runners: [runner("alpha", "idle")] });
  const body = (await (await server.request("/api/runners")).json()) as {
    counts: { idle: number };
    runners: { name: string; source: { name: string } }[];
  };
  assert.equal(body.runners[0]!.name, "alpha");
  assert.equal(body.runners[0]!.source.name, "josh/site");
  assert.equal(body.counts.idle, 1);
  for (const path of [
    "/tokens.css",
    "/dashboard.js",
    "/fonts/public-sans-latin.woff2",
    "/health",
  ]) {
    assert.equal((await server.request(path)).status, 200, path);
  }
  assert.equal((await server.request("/absent")).status, 404);
});
