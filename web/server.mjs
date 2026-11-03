// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { createCoordinationRoutes } from "./coordination-server.mjs";
import { AiError, defaultModel, draftWithOpenAi, restoreRecord } from "./ai.mjs";

const webRoot = fileURLToPath(new URL("./", import.meta.url));
const coreRoot = fileURLToPath(new URL("../dist/", import.meta.url));
function json(response, status, payload) {
  response
    .writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
    .end(JSON.stringify(payload));
}
async function readJson(request) {
  const parts = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4_000_000) {
      throw new AiError("BODY_TOO_LARGE", 413);
    }
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new AiError("REQUEST_INVALID");
  }
}

/** A loopback-only server. Credentials stay in this process, never in browser storage. */
export function createAppServer({
  apiKey = "",
  model = defaultModel,
  fetchImpl = fetch,
  directory = fileURLToPath(new URL("../.data", import.meta.url)),
  now,
} = {}) {
  let activeKey = apiKey;
  let activeModel = model;
  let busy = false;
  const coordinationRoutes = createCoordinationRoutes({
    directory,
    json,
    readJson,
    now,
    settings: () => ({ apiKey: activeKey, model: activeModel, fetchImpl }),
  });
  const server = createServer(async (request, response) => {
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cache-Control", "no-store");
    try {
      const address = server.address();
      const allowedHosts = [`127.0.0.1:${address.port}`, `localhost:${address.port}`];
      if (!allowedHosts.includes(request.headers.host)) {
        throw new AiError("HOST_FORBIDDEN", 403);
      }
      const pathname = new URL(request.url, "http://localhost").pathname;
      if (await coordinationRoutes(request, response, pathname)) {
        return;
      }
      if (pathname === "/api/ai/status" && request.method === "GET") {
        json(response, 200, {
          configured: Boolean(activeKey),
          model: activeModel,
          provider: "OpenAI",
        });
        return;
      }
      if (request.method === "POST" && ["/api/ai/configure", "/api/ai/draft"].includes(pathname)) {
        if (
          request.headers.origin !== `http://${request.headers.host}` ||
          request.headers["sec-fetch-site"] === "cross-site"
        ) {
          throw new AiError("ORIGIN_FORBIDDEN", 403);
        }
        if (request.headers["content-type"]?.split(";", 1)[0].trim() !== "application/json") {
          throw new AiError("CONTENT_TYPE_INVALID", 415);
        }
        const body = await readJson(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          throw new AiError("REQUEST_INVALID");
        }
        if (pathname === "/api/ai/configure") {
          if (busy) {
            throw new AiError("AI_BUSY", 409);
          }
          const newModel = body.model || activeModel;
          const newKey = body.apiKey || activeKey;
          if (typeof newKey !== "string" || !/^[^\s]{8,512}$/.test(newKey)) {
            throw new AiError("AI_KEY_REQUIRED");
          }
          if (typeof newModel !== "string" || !/^[a-zA-Z0-9_.:-]{1,120}$/.test(newModel)) {
            throw new AiError("AI_MODEL_INVALID");
          }
          activeKey = newKey;
          activeModel = newModel;
          json(response, 200, { configured: true, model: activeModel, provider: "OpenAI" });
          return;
        }
        if (busy) {
          throw new AiError("AI_BUSY", 409);
        }
        const session = restoreRecord(body.config, body.events);
        busy = true;
        try {
          json(
            response,
            200,
            await draftWithOpenAi(session, body.actorId, {
              apiKey: activeKey,
              model: activeModel,
              fetchImpl,
            }),
          );
        } finally {
          busy = false;
        }
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405).end();
        return;
      }
      let path;
      if (
        [
          "/",
          "/index.html",
          "/app.js",
          "/style.css",
          "/coordination.html",
          "/coordination.js",
          "/coordination.css",
        ].includes(pathname)
      ) {
        path = join(webRoot, pathname === "/" ? "index.html" : pathname.slice(1));
      } else if (/^\/core\/[a-z-]+\.js$/.test(pathname)) {
        path = join(coreRoot, pathname.slice(6));
      } else {
        response.writeHead(404).end("Not found");
        return;
      }
      const contents = await readFile(path);
      response.setHeader(
        "Content-Type",
        path.endsWith(".html")
          ? "text/html; charset=utf-8"
          : path.endsWith(".css")
            ? "text/css; charset=utf-8"
            : "text/javascript; charset=utf-8",
      );
      response.writeHead(200).end(request.method === "HEAD" ? undefined : contents);
    } catch (error) {
      if (response.headersSent || response.destroyed) {
        return;
      }
      if (error instanceof AiError) {
        json(response, error.status, { code: error.code });
      } else if (error.code === "ENOENT") {
        response.writeHead(404).end("Not found. Build the core before starting the app.");
      } else {
        json(response, 500, { code: "SERVER_ERROR" });
      }
    }
  });
  server.requestTimeout = 120_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
  } catch (error) {
    if (error.code !== "ENOENT") {
      // Keep configuration details out of an unhandled error report.
      // eslint-disable-next-line preserve-caught-error
      throw new Error("The standalone .env file could not be loaded.");
    }
  }
  const port = Number(process.env.DELIBERATION_PORT || 4317);
  createAppServer({
    apiKey: process.env.OPENAI_API_KEY || "",
    model: process.env.OPENAI_MODEL || defaultModel,
  }).listen(port, "127.0.0.1", () =>
    console.log(`Multi-party Agreements: http://127.0.0.1:${port}`),
  );
}
