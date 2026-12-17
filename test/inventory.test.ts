import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubError } from "../src/github.ts";
import { Inventory, versionStanding } from "../src/inventory.ts";

const runner = (
  name: string,
  status = "online",
  busy = false,
  labels = ["self-hosted", "Linux", "X64"],
) => ({
  id: name.length,
  name,
  os: "Linux",
  status,
  busy,
  version: "2.300.0",
  labels: labels.map((label) => ({ name: label })),
});
const repository = (full_name: string, admin = true, archived = false) => ({
  full_name,
  archived,
  permissions: { admin },
});

/** Answers from a table of paths. An Error in the table is thrown. */
function clientWith(answers: Record<string, unknown>) {
  const calls: string[] = [];
  const answer = (path: string, fallback: unknown) => {
    calls.push(path);
    const value = answers[path] ?? fallback;
    if (value instanceof Error) throw value;
    return value;
  };
  return {
    calls,
    async list<Item>(path: string): Promise<Item[]> {
      const fallback = path.startsWith("/repos/actions/runner/releases")
        ? [
            {
              tag_name: "v2.301.0",
              published_at: "2026-01-01T00:00:00Z",
              draft: false,
              prerelease: false,
            },
          ]
        : [];
      return answer(path, fallback) as Item[];
    },
  };
}

test("finds organization and repository runners and derives their status", async () => {
  const client = clientWith({
    "/user/orgs": [{ login: "acme" }],
    "/user/repos": [repository("josh/site")],
    "/orgs/acme/actions/runners": [runner("a", "online", true), runner("bb")],
    "/repos/josh/site/actions/runners": [runner("ccc", "offline", true)],
  });
  const inventory = new Inventory(client);
  await inventory.scan();
  const statuses = [...inventory.records.values()].flatMap((record) =>
    record.runners.map(({ name, status }) => [record.name, name, status]),
  );
  assert.deepEqual(statuses, [
    ["acme", "a", "busy"],
    ["acme", "bb", "idle"],
    ["josh/site", "ccc", "offline"],
  ]);
  assert.deepEqual(inventory.counts(), { busy: 1, idle: 1, offline: 1 });
  assert.equal(inventory.releases[0]!.version, "2.301.0");
});

test("separates the system from the labels a person chose", async () => {
  const client = clientWith({
    "/user/repos": [repository("josh/site")],
    "/repos/josh/site/actions/runners": [
      runner("a", "online", false, ["self-hosted", "macOS", "ARM64", "xcode"]),
    ],
  });
  const inventory = new Inventory(client);
  await inventory.scan();
  const found = inventory.records.get("josh/site")!.runners[0]!;
  assert.equal(found.architecture, "ARM64");
  assert.deepEqual(found.labels, ["xcode"]);
});

test("includes only the listed owners, and skips archived and unadministered repositories", async () => {
  const client = clientWith({
    "/user/orgs": [{ login: "Client" }, { login: "Acme" }],
    "/user/repos": [
      repository("josh/old", true, true),
      repository("josh/fork", false),
      repository("client/app"),
      repository("josh/site"),
    ],
  });
  const inventory = new Inventory(client, ["josh", "acme"]);
  await inventory.scan();
  assert.deepEqual([...inventory.records.keys()], ["Acme", "josh/site"]);
});

test("records when a runner's status changes", async () => {
  let now = new Date("2026-01-01T12:00:00Z");
  const answers: Record<string, unknown> = {
    "/user/repos": [repository("josh/site")],
    "/repos/josh/site/actions/runners": [runner("a")],
  };
  const inventory = new Inventory(clientWith(answers), [], () => now);
  await inventory.scan();
  const current = () => inventory.records.get("josh/site")!.runners[0]!;
  assert.equal(current().since, null, "unknown until a change is seen");

  now = new Date("2026-01-01T12:01:00Z");
  answers["/repos/josh/site/actions/runners"] = [runner("a", "online", true)];
  await inventory.refresh();
  assert.deepEqual(current().since, now);

  const changed = now;
  now = new Date("2026-01-01T12:02:00Z");
  await inventory.refresh();
  assert.deepEqual(current().since, changed, "unchanged status keeps its start");
});

test("refresh checks only sources that have had runners, even after they empty", async () => {
  const answers: Record<string, unknown> = {
    "/user/repos": [repository("josh/site"), repository("josh/empty")],
    "/repos/josh/site/actions/runners": [runner("a")],
  };
  const client = clientWith(answers);
  const inventory = new Inventory(client);
  await inventory.scan();

  answers["/repos/josh/site/actions/runners"] = [];
  await inventory.refresh();
  client.calls.length = 0;
  await inventory.refresh();
  assert.deepEqual(client.calls, ["/repos/josh/site/actions/runners"]);
});

test("keeps the last known runners and records the error when a check fails", async () => {
  const answers: Record<string, unknown> = {
    "/user/repos": [repository("josh/site")],
    "/repos/josh/site/actions/runners": [runner("a")],
  };
  const inventory = new Inventory(clientWith(answers));
  await inventory.scan();
  answers["/repos/josh/site/actions/runners"] = new GitHubError("GitHub answered with status 502.");
  await inventory.refresh();
  const record = inventory.records.get("josh/site")!;
  assert.equal(record.runners.length, 1);
  assert.equal(record.error, "GitHub answered with status 502.");
});

test("keeps known sources when listing fails", async () => {
  const answers: Record<string, unknown> = {
    "/user/repos": [repository("josh/site")],
    "/repos/josh/site/actions/runners": [runner("a")],
  };
  const inventory = new Inventory(clientWith(answers));
  await inventory.scan();
  answers["/user/repos"] = new GitHubError("GitHub rejected the token.");
  await inventory.scan();
  assert.equal(inventory.scanError, "GitHub rejected the token.");
  assert.equal(inventory.records.size, 1);
});

test("a defect is not hidden as a source error", async () => {
  const answers = {
    "/user/repos": [repository("josh/site")],
    "/repos/josh/site/actions/runners": new TypeError("defect"),
  };
  await assert.rejects(new Inventory(clientWith(answers)).scan(), TypeError);
});

test("judges a runner version by GitHub's 30-day rule", () => {
  const releases = [
    { version: "2.10.0", publishedAt: new Date("2026-03-10T00:00:00Z") },
    { version: "2.9.0", publishedAt: new Date("2026-01-01T00:00:00Z") },
    { version: "2.8.0", publishedAt: new Date("2025-12-01T00:00:00Z") },
  ];
  const now = new Date("2026-03-20T00:00:00Z");
  assert.equal(versionStanding("2.10.0", releases, now), "current");
  assert.equal(versionStanding("2.9.0", releases, now), "behind", "newer release is 10 days old");
  assert.equal(versionStanding("2.8.0", releases, now), "blocked", "2.9.0 came out 78 days ago");
  assert.equal(
    versionStanding("2.7.0", releases, now),
    "blocked",
    "older than every listed release",
  );
  assert.equal(versionStanding(null, releases, now), "current");
  assert.equal(versionStanding("2.9.0", [], now), "current");
});
