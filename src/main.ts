import { setTimeout as wait } from "node:timers/promises";
import { serve } from "@hono/node-server";
import { ConfigurationError, readConfiguration, type Configuration } from "./configuration.ts";
import { GitHubClient } from "./github.ts";
import { History } from "./history.ts";
import { Inventory } from "./inventory.ts";
import { createServer } from "./server.ts";

function log(message: string, details: object = {}) {
  console.log(
    JSON.stringify({ level: "info", time: new Date().toISOString(), message, ...details }),
  );
}

function loadConfiguration(): Configuration {
  try {
    return readConfiguration(process.env);
  } catch (error) {
    if (!(error instanceof ConfigurationError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

async function poll(
  inventory: Inventory,
  history: History,
  configuration: Configuration,
): Promise<never> {
  let nextScan = 0;
  while (true) {
    if (Date.now() >= nextScan) {
      await inventory.scan();
      // A failed listing is retried at the next refresh, not after a full scan interval.
      if (!inventory.scanError) nextScan = Date.now() + configuration.scanMinutes * 60_000;
      const records = [...inventory.records.values()];
      log("scan finished", {
        error: inventory.scanError,
        sources: records.length,
        runners: records.flatMap((record) => record.runners).length,
        denied: records.filter((record) => record.denied).map((record) => record.name),
      });
    } else {
      await inventory.refresh();
    }
    if (inventory.scanCompletedAt) history.record(new Date(), inventory.counts());
    await wait(configuration.refreshSeconds * 1000);
  }
}

const configuration = loadConfiguration();
log("configuration", { ...configuration, token: "[redacted]" });

const client = new GitHubClient(configuration.token);
const inventory = new Inventory(client, configuration.owners);
const history = new History();
const listener = serve(
  {
    fetch: createServer({
      inventory,
      history,
      client,
      owners: configuration.owners,
      refreshSeconds: configuration.refreshSeconds,
    }).fetch,
    hostname: configuration.host,
    port: configuration.port,
  },
  () => log("listening", { address: `http://${configuration.host}:${configuration.port}` }),
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => listener.close(() => process.exit(0)));
}

await poll(inventory, history, configuration);
