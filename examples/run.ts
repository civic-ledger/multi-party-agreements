// SPDX-License-Identifier: AGPL-3.0-only
import { apply, createSession, decide, project } from "../src/index.ts";
import type { Command, Event, Synthesis } from "../src/index.ts";
import { generateSynthesis, manualProvider } from "../src/providers.ts";
import { exampleConfig } from "./fixtures.ts";

for (const domain of ["architecture", "community"] as const) {
  const config = exampleConfig(domain);
  let session = createSession(config);
  const events: Event[] = [];
  let sequence = 0;
  const execute = (
    payload: Omit<Command, "id" | "actorId" | "expectedVersion" | "at">,
    actorId = "alex",
  ) => {
    const command = {
      ...payload,
      id: `command-${++sequence}`,
      actorId,
      expectedVersion: session.version,
      at: "2026-10-08T10:00:00.000Z",
    } as Command;
    for (const event of decide(session, command)) {
      events.push(event);
      session = apply(session, event);
    }
  };
  for (const participant of config.participants) {
    for (const category of config.categories) {
      execute(
        {
          type: "CONTRIBUTE",
          contribution: {
            id: `${participant.id}-${category.id}`,
            participantId: participant.id,
            categoryId: category.id,
            text: category.requiresResolution
              ? "Keep the recurring workload within our agreed limit."
              : "A reversible first phase would let us learn together.",
          },
        } as Command,
        participant.id,
      );
    }
  }
  const sourceIds = session.contributions.map((c) => c.id);
  const artifact: Synthesis = {
    id: "synthesis-1",
    summary: session.contributions.map((c) => ({ text: c.text, sourceIds: [c.id] })),
    tensions: [],
    options: [
      {
        id: "trial",
        title: "Try a bounded first phase",
        description: "Review after the first phase before extending the work.",
        conditions: [
          {
            text: "Agree a workload limit before starting, and review it at the end of the first phase.",
            sourceIds,
          },
        ],
        addressedSourceIds: sourceIds,
        unresolvedSourceIds: [],
      },
    ],
    provenance: {
      method: "MANUAL",
      provider: "example-facilitator",
      model: "none",
      templateVersion: "1",
    },
  };
  const synthesis = await generateSynthesis(session, manualProvider(artifact));
  execute({ type: "SYNTHESIZE", synthesis } as Command);
  for (const participant of config.participants) {
    execute(
      { type: "CONFIRM", synthesisId: synthesis.id, decision: "CONFIRM", detail: "" } as Command,
      participant.id,
    );
  }
  execute({ type: "SELECT", synthesisId: synthesis.id, optionId: "trial" } as Command);
  if (JSON.stringify(project(config, events)) !== JSON.stringify(session)) {
    throw new Error("Replay mismatch");
  }
  console.log(
    `${domain}: ${session.stage}; ${events.length} replayable events; selected ${session.outcome?.optionId}`,
  );
}
