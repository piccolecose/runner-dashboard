import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigurationError, readConfiguration } from "../src/configuration.ts";

test("needs only a token", () => {
  const configuration = readConfiguration({ GITHUB_TOKEN: "token" });
  assert.equal(configuration.host, "127.0.0.1");
  assert.equal(configuration.refreshSeconds, 30);
  assert.deepEqual(configuration.excludedOwners, []);
});

test("rejects a missing token and a number outside its range", () => {
  assert.throws(() => readConfiguration({}), ConfigurationError);
  assert.throws(
    () => readConfiguration({ GITHUB_TOKEN: "token", REFRESH_SECONDS: "1" }),
    /REFRESH_SECONDS must be a whole number from 5 to 3600/,
  );
});

test("reads excluded owners as a list", () => {
  const configuration = readConfiguration({ GITHUB_TOKEN: "t", EXCLUDED_OWNERS: "Acme, other," });
  assert.deepEqual(configuration.excludedOwners, ["acme", "other"]);
});
