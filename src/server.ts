import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { GitHubClient } from "./github.ts";
import type { History } from "./history.ts";
import type { Inventory } from "./inventory.ts";
import { parseView, renderPage } from "./page.ts";

const PUBLIC_DIRECTORY = fileURLToPath(new URL("../public", import.meta.url));

export type ServerInput = {
  inventory: Inventory;
  history: History;
  client: Pick<GitHubClient, "requestsRemaining">;
  owners: string[];
  refreshSeconds: number;
  now?: () => Date;
};

export function createServer({
  inventory,
  history,
  client,
  owners,
  refreshSeconds,
  now = () => new Date(),
}: ServerInput) {
  const server = new Hono();

  server.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        // The chart places its labels with a custom property in a style attribute.
        styleSrcAttr: ["'unsafe-inline'"],
        frameAncestors: ["'none'"],
      },
    }),
  );

  server.get("/", (context) => {
    context.header("cache-control", "no-store");
    return context.html(
      renderPage({
        inventory,
        history,
        view: parseView(context.req.query()),
        owners,
        refreshSeconds,
        requestsRemaining: client.requestsRemaining,
        now: now(),
      }),
    );
  });

  server.get("/api/runners", (context) => {
    const runners = [...inventory.records.values()].flatMap(
      ({ name, kind, checkedAt, error, runners }) =>
        runners.map((runner) => ({ ...runner, source: { name, kind, checkedAt, error } })),
    );
    return context.json({
      scanCompletedAt: inventory.scanCompletedAt,
      scanError: inventory.scanError,
      latestVersion: inventory.releases[0]?.version ?? null,
      counts: inventory.counts(),
      runners,
    });
  });

  server.get("/health", (context) => context.json({ status: "ok" }));

  server.use(serveStatic({ root: PUBLIC_DIRECTORY }));

  server.onError((error, context) => {
    const requestId = randomUUID();
    console.error(
      JSON.stringify({
        level: "error",
        code: "E_INTERNAL",
        requestId,
        message: error.message,
        stack: error.stack,
      }),
    );
    return context.text(
      `The page could not be built because of a defect in the dashboard. ` +
        `Search the server log for this reference. E_INTERNAL ${requestId}`,
      500,
    );
  });

  return server;
}
