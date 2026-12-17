import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubClient, GitHubError } from "../src/github.ts";

type Call = { url: string; headers: Record<string, string> };

function clientWith(responses: Response[], now = () => new Date("2026-01-01T12:00:00Z")) {
  const calls: Call[] = [];
  const fetchStub = (async (url: string, options: { headers: Record<string, string> }) => {
    calls.push({ url, headers: options.headers });
    const response = responses.shift();
    if (!response) throw new Error("connection refused");
    return response;
  }) as unknown as typeof fetch;
  return { client: new GitHubClient("token", fetchStub, now), calls };
}

test("follows every page of a list", async () => {
  const { client, calls } = clientWith([
    Response.json({ runners: [1] }, { headers: { link: '<https://next.test/2>; rel="next"' } }),
    Response.json({ runners: [2] }),
  ]);
  assert.deepEqual(await client.list("/orgs/a/actions/runners", "runners"), [1, 2]);
  assert.equal(calls[1]!.url, "https://next.test/2");
});

test("reuses the stored body when GitHub reports no change", async () => {
  const { client, calls } = clientWith([
    Response.json([1], { headers: { etag: '"abc"' } }),
    new Response(null, { status: 304 }),
  ]);
  await client.list("/user/orgs");
  assert.deepEqual(await client.list("/user/orgs"), [1]);
  assert.equal(calls[1]!.headers["if-none-match"], '"abc"');
});

test("marks a refusal as denied only when the token lacks access", async () => {
  const { client } = clientWith([
    new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "10" } }),
    new Response("{}", { status: 502 }),
  ]);
  await assert.rejects(client.list("/a"), (e) => e instanceof GitHubError && e.denied);
  await assert.rejects(client.list("/a"), (e) => e instanceof GitHubError && !e.denied);
});

test("stops sending requests until the rate limit resets", async () => {
  let time = new Date("2026-01-01T12:00:00Z");
  const reset = String(new Date("2026-01-01T12:30:00Z").getTime() / 1000);
  const { client, calls } = clientWith(
    [
      new Response("{}", {
        status: 403,
        headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset },
      }),
      Response.json([]),
    ],
    () => time,
  );
  const limited = (e: unknown) =>
    e instanceof GitHubError && !e.denied && e.message.includes("12:30 UTC");
  await assert.rejects(client.list("/a"), limited);
  await assert.rejects(client.list("/a"), limited);
  assert.equal(calls.length, 1);

  time = new Date("2026-01-01T12:30:01Z");
  await client.list("/a");
  assert.equal(calls.length, 2);
});

test("reports a network failure as a GitHub error", async () => {
  const { client } = clientWith([]);
  await assert.rejects(
    client.list("/a"),
    (e) => e instanceof GitHubError && e.message.includes("connection refused"),
  );
});
