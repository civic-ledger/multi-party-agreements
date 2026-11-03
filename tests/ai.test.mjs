// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { apply, createSession, decide } from "../dist/index.js";
import { aiInput, draftWithOpenAi, restoreRecord } from "../web/ai.mjs";
import { createAppServer } from "../web/server.mjs";

const key = "sk-synthetic-test-key";
function fixture() {
  const config = {
    id: "ai-test",
    issue: {
      title: "Choose an approach",
      description: "Compare options while preserving dissent.",
    },
    participants: [
      {
        id: "alex",
        kind: "HUMAN",
        role: "facilitator",
        permissions: ["CONTRIBUTE", "SYNTHESIZE", "CONFIRM", "SELECT", "CLOSE", "REOPEN"],
      },
      { id: "sam", kind: "HUMAN", role: "participant", permissions: ["CONTRIBUTE", "CONFIRM"] },
    ],
    categories: [
      {
        id: "concern",
        label: "Concrete concerns",
        required: true,
        requiresResolution: true,
        minimumLength: 10,
      },
    ],
    requiredContributorIds: ["alex", "sam"],
    requiredConfirmerIds: ["alex", "sam"],
  };
  let session = createSession(config);
  const events = [];
  const execute = (payload, actorId = "alex") => {
    const command = {
      ...payload,
      id: `command-${events.length + 1}`,
      actorId,
      expectedVersion: session.version,
      at: "2026-10-09T12:00:00Z",
    };
    const accepted = decide(session, command);
    events.push(...accepted);
    session = apply(session, accepted[0]);
  };
  for (const actorId of ["alex", "sam"]) {
    execute(
      {
        type: "CONTRIBUTE",
        contribution: {
          id: `source-${actorId}`,
          participantId: actorId,
          categoryId: "concern",
          text: "Keep the recurring workload within an agreed limit.",
        },
      },
      actorId,
    );
  }
  const artifact = () => {
    const ids = session.contributions.map((c) => c.id);
    return {
      summary: session.contributions.map((c) => ({ text: c.text, sourceIds: [c.id] })),
      tensions: [],
      options: [
        {
          id: "trial",
          title: "Try a limited phase",
          description: "Review workload before continuing.",
          conditions: [{ text: "Agree a workload limit before beginning.", sourceIds: ids }],
          addressedSourceIds: ids,
          unresolvedSourceIds: [],
        },
      ],
    };
  };
  return {
    config,
    events,
    artifact,
    execute,
    get session() {
      return session;
    },
  };
}
const output = (artifact) =>
  new Response(
    JSON.stringify({
      id: "response-test",
      model: "gpt-4.1-mini-2025-04-14",
      status: "completed",
      output: [
        { type: "message", content: [{ type: "output_text", text: JSON.stringify(artifact) }] },
      ],
    }),
    { status: 200 },
  );

test("OpenAI synthesis uses strict output, server credentials, minimized input, and trusted provenance", async () => {
  const f = fixture();
  const before = structuredClone(f.session);
  const result = await draftWithOpenAi(f.session, "alex", {
    apiKey: key,
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(options.headers.authorization, `Bearer ${key}`);
      const body = JSON.parse(options.body);
      assert.equal(body.store, false);
      assert.equal(body.text.format.strict, true);
      assert.equal(body.text.format.type, "json_schema");
      assert.equal(body.tools, undefined);
      assert.match(body.instructions, /untrusted participant data/);
      const input = JSON.parse(body.input);
      assert.equal(input.categories[0].requiresResolution, true);
      assert.equal(input.events, undefined);
      assert.equal(input.apiKey, undefined);
      assert.equal(input.contributions.length, 2);
      return output(f.artifact());
    },
  });
  assert.equal(result.synthesis.provenance.method, "MODEL");
  assert.equal(result.synthesis.provenance.provider, "openai");
  assert.equal(result.synthesis.provenance.model, "gpt-4.1-mini-2025-04-14");
  assert.equal(JSON.stringify(result).includes(key), false);
  assert.deepEqual(f.session, before);
  assert.equal(f.session.stage, "COLLECTING");
});

test("AI cannot forge approval, omit sources, or invent references", async () => {
  const f = fixture();
  for (const mutate of [
    (artifact) => {
      artifact.approved = true;
    },
    (artifact) => {
      artifact.summary.pop();
    },
    (artifact) => {
      artifact.options[0].conditions[0].sourceIds.push("fabricated");
    },
  ]) {
    const artifact = f.artifact();
    mutate(artifact);
    await assert.rejects(
      draftWithOpenAi(f.session, "alex", { apiKey: key, fetchImpl: async () => output(artifact) }),
      /AI_INVALID/,
    );
  }
});

test("model refusals, truncation, invalid credentials, and quota errors become bounded errors", async () => {
  const f = fixture();
  for (const [response, code] of [
    [
      new Response("provider body contains confidential details", { status: 401 }),
      "AI_KEY_INVALID",
    ],
    [
      new Response("provider body contains confidential details", { status: 429 }),
      "AI_RATE_LIMITED",
    ],
    [new Response(JSON.stringify({ status: "incomplete" })), "AI_INCOMPLETE"],
    [
      new Response(
        JSON.stringify({
          status: "completed",
          id: "refusal",
          output: [{ type: "message", content: [{ type: "refusal", refusal: "No" }] }],
        }),
      ),
      "AI_REFUSED",
    ],
  ]) {
    await assert.rejects(
      draftWithOpenAi(f.session, "alex", { apiKey: key, fetchImpl: async () => response }),
      (error) => error.code === code && !error.message.includes("confidential"),
    );
  }
  await assert.rejects(
    draftWithOpenAi(f.session, "alex", {
      apiKey: key,
      fetchImpl: async () => {
        throw new DOMException("Timed out", "TimeoutError");
      },
    }),
    /AI_TIMEOUT/,
  );
});

test("permissions, readiness, stage, and tampered records are checked before any provider call", async () => {
  const f = fixture();
  let calls = 0;
  const settings = {
    apiKey: key,
    fetchImpl: async () => {
      calls++;
      return output(f.artifact());
    },
  };
  await assert.rejects(draftWithOpenAi(f.session, "sam", settings), /ACTOR_FORBIDDEN/);
  await assert.rejects(
    draftWithOpenAi(createSession(f.config), "alex", settings),
    /CONTRIBUTIONS_INCOMPLETE/,
  );
  assert.deepEqual(restoreRecord(f.config, f.events), f.session);
  const forged = structuredClone(f.events);
  forged[0].command.contribution.participantId = "sam";
  assert.throws(() => restoreRecord(f.config, forged), /RECORD_INVALID/);
  const result = await draftWithOpenAi(f.session, "alex", settings);
  f.execute({ type: "SYNTHESIZE", synthesis: result.synthesis });
  await assert.rejects(draftWithOpenAi(f.session, "alex", settings), /STAGE_INVALID/);
  assert.equal(calls, 1);
  f.execute(
    {
      type: "CONFIRM",
      synthesisId: result.synthesis.id,
      decision: "MODIFY",
      detail: "Please set an explicit workload limit.",
    },
    "sam",
  );
  assert.equal(aiInput(f.session, "alex").modificationRequests.length, 1);
  assert.equal(aiInput(f.session, "alex").previousSynthesis.id, result.synthesis.id);
});

test("local server supports key setup without disclosure and rejects cross-origin or forged requests", async (t) => {
  const f = fixture();
  let calls = 0;
  const server = createAppServer({
    fetchImpl: async () => {
      calls++;
      return output(f.artifact());
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, suppliedOrigin = origin) =>
    fetch(origin + path, {
      method: "POST",
      headers: { origin: suppliedOrigin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const payload = { config: f.config, events: f.events, actorId: "alex" };
  assert.equal((await post("/api/ai/draft", payload)).status, 503);
  assert.equal(
    (await post("/api/ai/configure", { apiKey: key }, "https://unrelated.example")).status,
    403,
  );
  const configuration = await post("/api/ai/configure", { apiKey: key, model: "gpt-4.1-mini" });
  assert.equal(configuration.status, 200);
  assert.equal((await configuration.text()).includes(key), false);
  const status = await (await fetch(origin + "/api/ai/status")).json();
  assert.equal(status.configured, true);
  assert.equal(JSON.stringify(status).includes(key), false);
  assert.equal((await fetch(origin + "/.env")).status, 404);
  assert.equal((await fetch(origin + "/ai.mjs")).status, 404);
  const result = await (await post("/api/ai/draft", payload)).json();
  assert.equal(result.synthesis.provenance.method, "MODEL");
  assert.equal(JSON.stringify(result).includes(key), false);
  assert.equal(calls, 1);
  const forged = structuredClone(payload);
  forged.events[0].version = 50;
  assert.equal((await post("/api/ai/draft", forged)).status, 400);
  assert.equal(calls, 1);
});

test("only one provider request runs at once, and errors release the slot", async (t) => {
  const f = fixture();
  let resolveProvider;
  const server = createAppServer({
    apiKey: key,
    fetchImpl: () =>
      new Promise((resolve) => {
        resolveProvider = resolve;
      }),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = () =>
    fetch(origin + "/api/ai/draft", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ config: f.config, events: f.events, actorId: "alex" }),
    });
  const first = post();
  while (!resolveProvider) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.equal((await post()).status, 409);
  resolveProvider(new Response("Failed", { status: 503 }));
  assert.equal((await first).status, 502);
  resolveProvider = undefined;
  const next = post();
  while (!resolveProvider) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  resolveProvider(output(f.artifact()));
  assert.equal((await next).status, 200);
});
