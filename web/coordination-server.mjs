// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { createSession, project, decide, apply } from "../dist/index.js";
import {
  createCoordination,
  projectCoordination,
  decideCoordination,
  applyCoordination,
  fundingSummary,
  allocationStatus,
} from "../dist/donor-coordination.js";
import { AiError, draftWithOpenAi } from "./ai.mjs";

const hash = (token) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
const cleanName = (value) =>
  typeof value === "string" && value.trim().length >= 1 && value.length <= 100;
const identifier = (value) => typeof value === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(value);
export function createCoordinationRoutes({
  directory,
  json,
  readJson,
  settings,
  now = () => new Date().toISOString(),
}) {
  const pending = new Map();
  const file = (id) => {
    if (!identifier(id)) {
      throw new AiError("AGREEMENT_NOT_FOUND", 404);
    }
    return join(directory, `${id}.json`);
  };
  async function read(id) {
    try {
      return JSON.parse(await readFile(file(id), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") {
        throw new AiError("AGREEMENT_NOT_FOUND", 404);
      }
      throw error;
    }
  }
  async function save(record) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, `.${record.id}.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: "wx" });
    await rename(temporary, file(record.id));
  }
  async function serial(id, callback) {
    const previous = pending.get(id) || Promise.resolve();
    const operation = previous.catch(() => {}).then(callback);
    pending.set(id, operation);
    try {
      return await operation;
    } finally {
      if (pending.get(id) === operation) {
        pending.delete(id);
      }
    }
  }
  function authenticate(record, request) {
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    if (!token || token.length > 256) {
      throw new AiError("ACCESS_REQUIRED", 401);
    }
    const supplied = Buffer.from(hash(token), "hex");
    const partyId = Object.entries(record.access).find(([, digest]) =>
      timingSafeEqual(Buffer.from(digest, "hex"), supplied),
    )?.[0];
    if (!partyId) {
      throw new AiError("ACCESS_REQUIRED", 401);
    }
    return record.config.parties.find((p) => p.id === partyId);
  }
  function projectRecord(record) {
    return {
      coordination: projectCoordination(record.config, record.coordinationEvents),
      deliberation: project(record.sessionConfig, record.deliberationEvents),
    };
  }
  async function reconcile(record) {
    const { coordination } = projectRecord(record);
    const accepted = decideCoordination(coordination, {
      id: randomUUID(),
      actorId: "system-expiry",
      type: "RECONCILE_EXPIRY",
      at: now(),
      expectedVersion: coordination.version,
    });
    if (accepted.length) {
      record.coordinationEvents.push(...accepted);
      record.revision++;
      await save(record);
    }
  }
  function view(record, actor) {
    const projected = projectRecord(record),
      at = now();
    return {
      id: record.id,
      revision: record.revision,
      config: record.config,
      sessionConfig: record.sessionConfig,
      coordinationEvents: record.coordinationEvents,
      deliberationEvents: record.deliberationEvents,
      ...projected,
      summary: fundingSummary(projected.coordination, at),
      allocation: allocationStatus(projected.coordination, at),
      actor,
      asOf: at,
    };
  }
  function requireOrigin(request) {
    if (
      request.headers.origin !== `http://${request.headers.host}` ||
      request.headers["sec-fetch-site"] === "cross-site"
    ) {
      throw new AiError("ORIGIN_FORBIDDEN", 403);
    }
    if (request.headers["content-type"]?.split(";", 1)[0].trim() !== "application/json") {
      throw new AiError("CONTENT_TYPE_INVALID", 415);
    }
  }
  return async function route(request, response, pathname) {
    if (!pathname.startsWith("/api/agreements")) {
      return false;
    }
    if (request.method === "POST") {
      requireOrigin(request);
    }
    if (pathname === "/api/agreements" && request.method === "POST") {
      const body = await readJson(request);
      if (
        !body ||
        !Array.isArray(body.donorNames) ||
        body.donorNames.length < 2 ||
        body.donorNames.length > 24 ||
        !body.donorNames.every(cleanName) ||
        ![body.coordinatorName, body.recipientName, body.verifierName].every(cleanName)
      ) {
        throw new AiError("PARTIES_INVALID");
      }
      const names = [
        body.coordinatorName,
        body.recipientName,
        body.verifierName,
        ...body.donorNames,
      ].map((value) => value.trim());
      if (new Set(names).size !== names.length) {
        throw new AiError("PARTIES_INVALID");
      }
      const id = randomUUID();
      const parties = names.map((name, index) => ({
        id: randomUUID(),
        name,
        role:
          index === 0
            ? "COORDINATOR"
            : index === 1
              ? "RECIPIENT"
              : index === 2
                ? "VERIFIER"
                : "DONOR",
      }));
      const config = {
        id,
        title: body.title,
        outcome: body.outcome,
        currency: body.currency,
        targetMinor: body.targetMinor,
        parties,
        fundingRule: "ALL_OR_NOTHING",
      };
      try {
        createCoordination(config);
      } catch (error) {
        throw new AiError(error.code || "COORDINATION_INVALID");
      }
      const sessionConfig = {
        id,
        issue: { title: config.title, description: config.outcome },
        participants: parties.map((p) => ({
          id: p.id,
          name: p.name,
          kind: "HUMAN",
          role: p.role.toLowerCase(),
          permissions:
            p.role === "COORDINATOR"
              ? ["CONTRIBUTE", "CONFIRM", "SYNTHESIZE", "SELECT", "CLOSE", "REOPEN"]
              : p.role === "VERIFIER"
                ? []
                : ["CONTRIBUTE", "CONFIRM"],
        })),
        categories: [
          {
            id: "priorities",
            label: "Desired outcome",
            required: true,
            requiresResolution: false,
            minimumLength: 10,
          },
          {
            id: "concerns",
            label: "Concerns and uncertainties",
            required: true,
            requiresResolution: true,
            minimumLength: 10,
          },
          {
            id: "suggestions",
            label: "Suggested conditions",
            required: true,
            requiresResolution: false,
            minimumLength: 10,
          },
        ],
        requiredContributorIds: parties
          .filter((p) => p.role === "DONOR" || p.role === "RECIPIENT")
          .map((p) => p.id),
        requiredConfirmerIds: parties
          .filter((p) => p.role === "DONOR" || p.role === "RECIPIENT")
          .map((p) => p.id),
      };
      createSession(sessionConfig);
      const tokens = parties.map((p) => ({ ...p, token: newToken() }));
      const record = {
        protocolVersion: 1,
        id,
        revision: 0,
        config,
        sessionConfig,
        coordinationEvents: [],
        deliberationEvents: [],
        access: Object.fromEntries(tokens.map((p) => [p.id, hash(p.token)])),
      };
      await save(record);
      json(response, 201, {
        id,
        accessToken: tokens[0].token,
        invites: tokens.slice(1),
        record: view(record, parties[0]),
      });
      return true;
    }
    const match = pathname.match(
      /^\/api\/agreements\/([a-zA-Z0-9-]+)(?:\/(commands|invites|ai))?$/,
    );
    if (!match) {
      json(response, 404, { code: "AGREEMENT_NOT_FOUND" });
      return true;
    }
    const [, id, action] = match;
    if (request.method === "GET" && !action) {
      await serial(id, async () => {
        const record = await read(id),
          actor = authenticate(record, request);
        await reconcile(record);
        json(response, 200, view(record, actor));
      });
      return true;
    }
    if (request.method !== "POST" || !action) {
      json(response, 405, { code: "METHOD_INVALID" });
      return true;
    }
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AiError("REQUEST_INVALID");
    }
    if (action === "ai") {
      const snapshot = await serial(id, async () => {
        const record = await read(id),
          actor = authenticate(record, request);
        await reconcile(record);
        return { record, actor, ...projectRecord(record) };
      });
      if (snapshot.actor.role !== "COORDINATOR") {
        throw new AiError("PARTY_FORBIDDEN", 403);
      }
      const result = await draftWithOpenAi(snapshot.deliberation, snapshot.actor.id, {
        ...settings(),
        context: {
          kind: "DONOR_COORDINATION",
          fundingRule: "ALL_OR_NOTHING",
          targetMinor: snapshot.record.config.targetMinor,
          currency: snapshot.record.config.currency,
          pledges: snapshot.coordination.pledges,
          funding: fundingSummary(snapshot.coordination, now()),
          at: now(),
          rule: "Intention, conditional offer, accepted commitment, independently verified reservation, and recipient-confirmed delivery are distinct. Unreserved or expired offers never count as ready allocation. This is a proposed test policy, not a meeting-approved protocol.",
        },
      });
      json(response, 200, { ...result, recordRevision: snapshot.record.revision });
      return true;
    }
    await serial(id, async () => {
      const record = await read(id),
        actor = authenticate(record, request);
      await reconcile(record);
      if (action === "invites") {
        if (actor.role !== "COORDINATOR") {
          throw new AiError("PARTY_FORBIDDEN", 403);
        }
        const invited = record.config.parties.find(
          (p) => p.id === body.participantId && p.id !== actor.id,
        );
        if (!invited) {
          throw new AiError("PARTIES_INVALID");
        }
        const token = newToken();
        record.access[invited.id] = hash(token);
        await save(record);
        json(response, 200, { ...invited, token });
        return;
      }
      const state = projectRecord(record);
      const commandId = body.command?.id;
      const duplicate = [...record.coordinationEvents, ...record.deliberationEvents].find(
        (event) => event.command.id === commandId,
      );
      if (duplicate) {
        if (duplicate.command.actorId !== actor.id) {
          throw new AiError("COMMAND_INVALID");
        }
        json(response, 200, view(record, actor));
        return;
      }
      if (body.expectedRevision !== record.revision) {
        throw new AiError("VERSION_CONFLICT", 409);
      }
      if (!body.command || !["COORDINATION", "DELIBERATION"].includes(body.channel)) {
        throw new AiError("COMMAND_INVALID");
      }
      const command = {
        ...body.command,
        actorId: actor.id,
        at: now(),
        expectedVersion:
          body.channel === "COORDINATION" ? state.coordination.version : state.deliberation.version,
      };
      try {
        if (body.channel === "COORDINATION") {
          if (command.type === "RECONCILE_EXPIRY") {
            throw new AiError("PARTY_FORBIDDEN", 403);
          }
          if (command.type === "ANNOUNCE_AND_OFFER") {
            let next = state.coordination;
            const staged = [];
            for (const [index, type] of ["ANNOUNCE_INTENTION", "PUBLISH_OFFER"].entries()) {
              const accepted = decideCoordination(next, {
                ...command,
                type,
                id: index === 0 ? command.id : `${command.id}:offer`,
                expectedVersion: next.version,
              });
              for (const event of accepted) {
                next = applyCoordination(next, event);
                staged.push(event);
              }
            }
            record.coordinationEvents.push(...staged);
          } else {
            const accepted = decideCoordination(state.coordination, command);
            for (const event of accepted) {
              applyCoordination(state.coordination, event);
            }
            record.coordinationEvents.push(...accepted);
          }
        } else {
          if (command.type === "CONTRIBUTE_BATCH") {
            if (
              !Array.isArray(command.contributions) ||
              command.contributions.length < 1 ||
              command.contributions.length > 32
            ) {
              throw new AiError("CONTRIBUTION_INVALID");
            }
            let next = state.deliberation;
            const staged = [];
            for (const [index, contribution] of command.contributions.entries()) {
              const accepted = decide(next, {
                id: index === 0 ? command.id : `${command.id}:${index}`,
                actorId: actor.id,
                at: command.at,
                expectedVersion: next.version,
                type: "CONTRIBUTE",
                contribution,
              });
              for (const event of accepted) {
                next = apply(next, event);
                staged.push(event);
              }
            }
            record.deliberationEvents.push(...staged);
          } else {
            const accepted = decide(state.deliberation, command);
            for (const event of accepted) {
              apply(state.deliberation, event);
            }
            record.deliberationEvents.push(...accepted);
          }
        }
      } catch (error) {
        if (error instanceof AiError) {
          throw error;
        }
        const code =
          error.code || (/^[A-Z_]+$/.test(error.message) ? error.message : "COMMAND_INVALID");
        throw new AiError(
          code,
          ["PARTY_FORBIDDEN", "ACTOR_FORBIDDEN", "AGREEMENT_PARTY_FORBIDDEN"].includes(code)
            ? 403
            : 400,
        );
      }
      record.revision++;
      await save(record);
      json(response, 200, view(record, actor));
    });
    return true;
  };
}
