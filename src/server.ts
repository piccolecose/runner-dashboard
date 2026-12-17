import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { GitHubClient } from "./github.ts";
import type { Inventory } from "./inventory.ts";
import { parseFilter, renderPage } from "./page.ts";

const PUBLIC_DIRECTORY = fileURLToPath(new URL("../public", import.meta.url));

export function createServer(
  inventory: Inventory,
  client: Pick<GitHubClient, "requestsRemaining">,
  now = () => new Date(),
) {
  const server = new Hono();

  server.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        frameAncestors: ["'none'"],
      },
    }),
  );

  server.get("/", (context) => {
    context.header("cache-control", "no-store");
    return context.html(
      renderPage({
        inventory,
        filter: parseFilter(context.req.query("status")),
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
