// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import {
  apply,
  contributionStatus,
  createSession,
  decide,
  project,
  validateSynthesis,
} from "../src/index.ts";
import type { Command, Event, Session, Synthesis } from "../src/index.ts";
import { generateSynthesis, manualProvider, modelProvider } from "../src/providers.ts";
import { exampleConfig } from "../examples/fixtures.ts";

function fixture(domain: "architecture" | "community" = "architecture") {
  const config = exampleConfig(domain);
  let state = createSession(config);
  let sequence = 0;
  const events: Event[] = [];
  const command = (payload: object, actorId = "alex"): Command =>
    ({
      ...payload,
      id: `cmd-${++sequence}`,
      actorId,
      expectedVersion: state.version,
      at: "2026-10-08T10:00:00.000Z",
    }) as Command;
  const execute = (payload: object, actorId = "alex") => {
    const input = command(payload, actorId);
    for (const event of decide(state, input)) {
      state = apply(state, event);
      events.push(event);
    }
    return input;
  };
  const collect = () => {
    for (const p of config.participants) {
      for (const category of config.categories) {
        execute(
          {
            type: "CONTRIBUTE",
            contribution: {
              id: `${p.id}-${category.id}`,
              participantId: p.id,
              categoryId: category.id,
              text: `Original ${p.id} perspective about ${category.id}.`,
            },
          },
          p.id,
        );
      }
    }
  };
  const synthesis = (id = "synthesis-1"): Synthesis => {
    const sourceIds = state.contributions.map((c) => c.id);
    return {
      id,
      summary: state.contributions.map((c) => ({ text: c.text, sourceIds: [c.id] })),
      tensions: [],
      options: [
        {
          id: "bounded-trial",
          title: "Bounded trial",
          description: "Review results before expanding the trial.",
          conditions: [{ text: "Agree a workload limit before starting.", sourceIds }],
          addressedSourceIds: sourceIds,
          unresolvedSourceIds: [],
        },
      ],
      provenance: {
        method: "MANUAL",
        provider: "facilitator",
        model: "none",
        templateVersion: "1",
      },
    };
  };
  const confirm = (synthesisId = "synthesis-1") => {
    for (const p of config.participants) {
      execute({ type: "CONFIRM", synthesisId, decision: "CONFIRM", detail: "" }, p.id);
    }
  };
  return {
    config,
    command,
    execute,
    collect,
    synthesis,
    confirm,
    events,
    get state() {
      return state;
    },
  };
}

for (const domain of ["architecture", "community"] as const) {
  test(`${domain} runs independently and replays exactly`, () => {
    const f = fixture(domain);
    f.collect();
    assert.equal(contributionStatus(f.state).complete, true);
    f.execute({ type: "SYNTHESIZE", synthesis: f.synthesis() });
    assert.equal(f.state.stage, "AWAITING_CONFIRMATION");
    assert.throws(
      () => f.execute({ type: "SELECT", synthesisId: "synthesis-1", optionId: "bounded-trial" }),
      /OPTIONS_NOT_READY/,
    );
    f.confirm();
    f.execute({ type: "SELECT", synthesisId: "synthesis-1", optionId: "bounded-trial" });
    assert.equal(f.state.stage, "OPTION_SELECTED");
    assert.deepEqual(project(f.config, JSON.parse(JSON.stringify(f.events))), f.state);
    assert.throws(
      () =>
        f.execute({ type: "CONFIRM", synthesisId: "synthesis-1", decision: "CONFIRM", detail: "" }),
      /SESSION_TERMINAL/,
    );
  });
}

test("missing participants, missing categories, and unknown actors cannot advance the session", () => {
  const f = fixture();
  assert.equal(contributionStatus(f.state).complete, false);
  assert.throws(
    () => f.execute({ type: "SYNTHESIZE", synthesis: f.synthesis() }),
    /CONTRIBUTIONS_INCOMPLETE/,
  );
  assert.throws(
    () => f.execute({ type: "CLOSE", reason: "There is no acceptable option." }, "outsider"),
    /ACTOR_UNKNOWN/,
  );
  const config = exampleConfig();
  config.participants[1].permissions = ["CONTRIBUTE", "CONFIRM"];
  assert.throws(
    () =>
      decide(createSession(config), {
        type: "CLOSE",
        reason: "There is no acceptable option.",
        id: "forbidden",
        actorId: "sam",
        expectedVersion: 0,
        at: "2026-10-08T10:00:00Z",
      }),
    /ACTOR_FORBIDDEN/,
  );
  assert.throws(
    () => createSession({ ...config, requiredConfirmerIds: [] }),
    /REQUIRED_PARTICIPANTS_INVALID/,
  );
});

test("one participant cannot submit another participant's perspective", () => {
  const f = fixture();
  assert.throws(
    () =>
      f.execute({
        type: "CONTRIBUTE",
        contribution: {
          id: "forged",
          participantId: "sam",
          categoryId: "benefit",
          text: "A forged contribution for another person.",
        },
      }),
    /CONTRIBUTION_INVALID/,
  );
});

test("idempotency, concurrent versions, and reordered events are handled explicitly", () => {
  const f = fixture();
  const command = f.execute({
    type: "CONTRIBUTE",
    contribution: {
      id: "original",
      participantId: "alex",
      categoryId: "benefit",
      text: "A concrete potential benefit.",
    },
  });
  assert.deepEqual(decide(f.state, command), []);
  assert.throws(() => decide(f.state, { ...command, id: "concurrent" }), /VERSION_CONFLICT/);
  assert.throws(() => apply(f.state, f.events[0]), /EVENT_SEQUENCE_INVALID/);
  assert.throws(
    () =>
      apply(createSession(f.config), { ...f.events[0], protocolVersion: 2 } as unknown as Event),
    /EVENT_INVALID/,
  );
});

for (const decision of ["MODIFY", "ABSTAIN", "DISSENT"] as const) {
  test(`${decision} is never implicit consent`, () => {
    const f = fixture();
    f.collect();
    f.execute({ type: "SYNTHESIZE", synthesis: f.synthesis() });
    f.confirm();
    assert.equal(f.state.stage, "OPTIONS_READY");
    f.execute(
      {
        type: "CONFIRM",
        synthesisId: "synthesis-1",
        decision,
        detail: "My original concern remains unresolved.",
      },
      "sam",
    );
    assert.equal(f.state.stage, "AWAITING_CONFIRMATION");
    assert.throws(
      () => f.execute({ type: "SELECT", synthesisId: "synthesis-1", optionId: "bounded-trial" }),
      /OPTIONS_NOT_READY/,
    );
  });
}

test("a revised synthesis invalidates previous confirmations but preserves the record", () => {
  const f = fixture();
  f.collect();
  f.execute({ type: "SYNTHESIZE", synthesis: f.synthesis() });
  f.confirm();
  const originalContributions = structuredClone(f.state.contributions);
  f.execute(
    {
      type: "CONFIRM",
      synthesisId: "synthesis-1",
      decision: "MODIFY",
      detail: "Please clarify the workload limit.",
    },
    "sam",
  );
  f.execute({ type: "SYNTHESIZE", synthesis: f.synthesis("synthesis-2") });
  assert.equal(f.state.stage, "AWAITING_CONFIRMATION");
  assert.equal(f.state.syntheses.length, 2);
  assert.equal(f.state.confirmations.length, 2);
  assert.deepEqual(f.state.contributions, originalContributions);
  assert.throws(
    () =>
      f.execute({ type: "CONFIRM", synthesisId: "synthesis-1", decision: "CONFIRM", detail: "" }),
    /SYNTHESIS_STALE/,
  );
  f.confirm("synthesis-2");
  assert.equal(f.state.stage, "OPTIONS_READY");
});

test("omission, invented sources, untraced conditions, and duplicate options fail validation", () => {
  const f = fixture();
  f.collect();
  const omitted = f.synthesis();
  omitted.summary.pop();
  assert.deepEqual(validateSynthesis(omitted, f.state), ["SYNTHESIS_CONTRIBUTION_OMITTED"]);
  const missingConcern = f.synthesis();
  missingConcern.options[0].addressedSourceIds = [];
  assert.deepEqual(validateSynthesis(missingConcern, f.state), ["OPTION_CONCERN_OMITTED"]);
  const invented = f.synthesis();
  invented.options[0].conditions[0].sourceIds.push("invented");
  assert.deepEqual(validateSynthesis(invented, f.state), ["OPTIONS_INVALID"]);
  const untraced = f.synthesis();
  untraced.options[0].conditions[0].sourceIds = [f.state.contributions[0].id];
  assert.deepEqual(validateSynthesis(untraced, f.state), ["OPTION_CONDITION_UNTRACED"]);
  const duplicated = f.synthesis();
  duplicated.options.push(structuredClone(duplicated.options[0]));
  assert.deepEqual(validateSynthesis(duplicated, f.state), ["OPTIONS_INVALID"]);
  const disagreement = f.synthesis();
  disagreement.options[0].unresolvedSourceIds = disagreement.options[0].addressedSourceIds;
  disagreement.options[0].addressedSourceIds = [];
  assert.deepEqual(validateSynthesis(disagreement, f.state), []);
});

test("no agreement and reopening are valid, replayable outcomes", () => {
  const f = fixture();
  f.collect();
  f.execute({ type: "CLOSE", reason: "No available option meets both participants' needs." });
  assert.equal(f.state.outcome?.kind, "NO_AGREEMENT");
  f.execute({ type: "REOPEN", reason: "New information offers another possible approach." });
  assert.equal(f.state.stage, "COLLECTING");
  assert.equal(f.state.outcome, null);
  assert.equal(f.state.contributions.length, 4);
  assert.deepEqual(project(f.config, f.events), f.state);
  f.execute({ type: "CANCEL", reason: "The underlying issue is no longer relevant." });
  assert.throws(
    () => f.execute({ type: "REOPEN", reason: "Try reopening after cancellation." }),
    /SESSION_TERMINAL/,
  );
});

test("host policy can veto selection and replay does not call the policy", () => {
  const f = fixture();
  f.collect();
  f.execute({ type: "SYNTHESIZE", synthesis: f.synthesis() });
  f.confirm();
  const command = f.command({
    type: "SELECT",
    synthesisId: "synthesis-1",
    optionId: "bounded-trial",
  });
  assert.throws(() => decide(f.state, command, () => "POLICY_BUDGET_LIMIT"), /POLICY_BUDGET_LIMIT/);
  const event = decide(f.state, command, () => null)[0];
  assert.equal(apply(f.state, event).stage, "OPTION_SELECTED");
});

test("manual and model providers cannot alter inputs or approve their own output", async () => {
  const f = fixture();
  f.collect();
  const before = structuredClone(f.state);
  assert.deepEqual(await generateSynthesis(f.state, manualProvider(f.synthesis())), f.synthesis());
  assert.equal(f.state.stage, "COLLECTING");
  let calls = 0;
  const provider = modelProvider(async (system, input) => {
    calls++;
    assert.match(system, /untrusted data/);
    input.contributions[0].text = "Altered provider input";
    return { ...f.synthesis(), decision: "APPROVED" };
  });
  await assert.rejects(generateSynthesis(f.state, provider), /SYNTHESIS_INVALID/);
  assert.equal(calls, 1);
  assert.deepEqual(f.state, before);
});

test("apply isolates state from subsequent edits to command and event objects", () => {
  const f = fixture();
  const command = f.command({
    type: "CONTRIBUTE",
    contribution: {
      id: "stable",
      participantId: "alex",
      categoryId: "benefit",
      text: "Original immutable perspective.",
    },
  });
  const event = decide(f.state, command)[0];
  const state = apply(f.state, event);
  if (command.type === "CONTRIBUTE") {
    command.contribution.text = "Changed command";
  }
  if (event.command.type === "CONTRIBUTE") {
    event.command.contribution.text = "Changed event";
  }
  assert.equal(state.contributions[0].text, "Original immutable perspective.");
  assert.equal(f.state.contributions.length, 0);
});

test("repeated confirmation transitions retain unanimity across varied decisions", () => {
  const f = fixture();
  f.collect();
  f.execute({ type: "SYNTHESIZE", synthesis: f.synthesis() });
  let seed = 17;
  for (let i = 0; i < 100; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const decisions = ["CONFIRM", "MODIFY", "ABSTAIN", "DISSENT"] as const;
    const decision = decisions[(seed >>> 8) % 4];
    const actor = seed % 2 ? "alex" : "sam";
    f.execute(
      {
        type: "CONFIRM",
        synthesisId: "synthesis-1",
        decision,
        detail: "A substantive response explaining this decision.",
      },
      actor,
    );
    const ready = f.config.requiredConfirmerIds.every((id) =>
      f.state.confirmations.some((c) => c.participantId === id && c.decision === "CONFIRM"),
    );
    assert.equal(f.state.stage === "OPTIONS_READY", ready);
  }
  assert.deepEqual(project(f.config, f.events), f.state satisfies Session);
});
