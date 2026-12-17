import assert from "node:assert/strict";
import { test } from "node:test";
import { Inventory, type SourceRecord } from "../src/inventory.ts";
import { createServer } from "../src/server.ts";

const NOW = new Date("2026-01-01T12:00:00Z");

function serverWith(...records: Partial<SourceRecord>[]) {
  const inventory = new Inventory({ list: async () => [] });
  inventory.scanCompletedAt = NOW;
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
  return createServer(inventory, { requestsRemaining: 4000 }, () => NOW);
}

const runner = (name: string, status: "busy" | "idle" | "offline") => ({
  id: 7,
  name,
  status,
  operatingSystem: "Linux",
  version: null,
  labels: ["self-hosted"],
});

const read = async (server: ReturnType<typeof serverWith>, path: string) =>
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
});

test("filters by status and ignores an unknown filter", async () => {
  const server = serverWith({ runners: [runner("alpha", "idle"), runner("beta", "busy")] });
  const busy = await read(server, "/?status=busy");
  assert.ok(busy.includes("beta") && !busy.includes("alpha"));
  const unknown = await read(server, "/?status=toString");
  assert.ok(unknown.includes("beta") && unknown.includes("alpha"));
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
  const inventory = new Inventory({ list: async () => [] });
  inventory.scanError = "GitHub rejected the token.";
  const server = createServer(inventory, { requestsRemaining: null }, () => NOW);
  const page = await read(server, "/");
  assert.match(page, /GitHub rejected the token/);
  assert.doesNotMatch(page, /No runners found/);
});

test("serves runners as JSON, static files, and a health check", async () => {
  const server = serverWith({ runners: [runner("alpha", "idle")] });
  const body = (await (await server.request("/api/runners")).json()) as {
    runners: { name: string; source: { name: string } }[];
  };
  assert.equal(body.runners[0]!.name, "alpha");
  assert.equal(body.runners[0]!.source.name, "josh/site");
  assert.equal((await server.request("/tokens.css")).status, 200);
  assert.equal((await server.request("/health")).status, 200);
  assert.equal((await server.request("/absent")).status, 404);
});
