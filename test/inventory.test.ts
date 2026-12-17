import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubError } from "../src/github.ts";
import { Inventory } from "../src/inventory.ts";

const runner = (name: string, status = "online", busy = false) => ({
  id: 1,
  name,
  os: "Linux",
  status,
  busy,
  labels: [{ name: "self-hosted" }],
});
const repository = (full_name: string, admin = true, archived = false) => ({
  full_name,
  archived,
  permissions: { admin },
});

/** Answers from a table of paths. An Error in the table is thrown. */
function clientWith(answers: Record<string, unknown[] | Error>) {
  const calls: string[] = [];
  return {
    calls,
    async list<Item>(path: string): Promise<Item[]> {
      calls.push(path);
      const answer = answers[path] ?? [];
      if (answer instanceof Error) throw answer;
      return answer as Item[];
    },
  };
}

test("finds organization and repository runners and derives their status", async () => {
  const client = clientWith({
    "/user/orgs": [{ login: "acme" }],
    "/user/repos": [repository("josh/site")],
    "/orgs/acme/actions/runners": [runner("a", "online", true), runner("b")],
    "/repos/josh/site/actions/runners": [runner("c", "offline", true)],
  });
  const inventory = new Inventory(client);
  await inventory.scan();
  const statuses = [...inventory.records.values()].flatMap((record) =>
    record.runners.map(({ name, status }) => [record.name, name, status]),
  );
  assert.deepEqual(statuses, [
    ["acme", "a", "busy"],
    ["acme", "b", "idle"],
    ["josh/site", "c", "offline"],
  ]);
});

test("skips archived repositories, those without admin rights, and excluded owners", async () => {
  const client = clientWith({
    "/user/orgs": [{ login: "Client" }],
    "/user/repos": [
      repository("josh/old", true, true),
      repository("other/site", false),
      repository("client/app"),
      repository("josh/site"),
    ],
  });
  const inventory = new Inventory(client, ["client"]);
  await inventory.scan();
  assert.deepEqual([...inventory.records.keys()], ["josh/site"]);
});

test("refresh checks only sources that have had runners, even after they empty", async () => {
  const answers: Record<string, unknown[]> = {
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
  const answers: Record<string, unknown[] | Error> = {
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
  const answers: Record<string, unknown[] | Error> = {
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
