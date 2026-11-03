// SPDX-License-Identifier: AGPL-3.0-only
import {
  collectionAllowed,
  confirmationAllowed,
  confirmationsReady,
  synthesisAllowed,
} from "./policy.ts";
import { validId, validText, validateSynthesis } from "./validation.ts";
import type {
  Command,
  Event,
  Permission,
  SelectionPolicy,
  Session,
  SessionConfig,
  Synthesis,
} from "./types.ts";
export * from "./types.ts";
export * from "./policy.ts";
export * from "./agreements.ts";
export { validateSynthesis, validateOptions } from "./validation.ts";

export class DeliberationError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.name = "DeliberationError";
    this.code = code;
  }
}
function requireCondition(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new DeliberationError(code);
  }
}
const permissions: Permission[] = [
  "CONTRIBUTE",
  "SYNTHESIZE",
  "CONFIRM",
  "SELECT",
  "CLOSE",
  "REOPEN",
];
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function createSession(config: SessionConfig): Session {
  requireCondition(
    validId(config.id) &&
      validText(config.issue?.title, 1, 180) &&
      validText(config.issue?.description),
    "SESSION_INVALID",
  );
  requireCondition(
    Array.isArray(config.participants) &&
      config.participants.length > 0 &&
      config.participants.length <= 128,
    "PARTICIPANTS_INVALID",
  );
  const ids = new Set(config.participants.map((p) => p.id));
  requireCondition(
    ids.size === config.participants.length &&
      config.participants.every(
        (p) =>
          validId(p.id) &&
          ["HUMAN", "SOFTWARE"].includes(p.kind) &&
          validText(p.role, 1, 100) &&
          Array.isArray(p.permissions) &&
          new Set(p.permissions).size === p.permissions.length &&
          p.permissions.every((permission) => permissions.includes(permission)),
      ),
    "PARTICIPANTS_INVALID",
  );
  requireCondition(
    Array.isArray(config.categories) &&
      config.categories.length > 0 &&
      config.categories.length <= 32 &&
      new Set(config.categories.map((c) => c.id)).size === config.categories.length &&
      config.categories.every(
        (c) =>
          validId(c.id) &&
          typeof c.required === "boolean" &&
          typeof c.requiresResolution === "boolean" &&
          Number.isInteger(c.minimumLength) &&
          c.minimumLength >= 1 &&
          c.minimumLength <= 2000,
      ),
    "CATEGORIES_INVALID",
  );
  for (const [required, permission] of [
    [config.requiredContributorIds, "CONTRIBUTE"],
    [config.requiredConfirmerIds, "CONFIRM"],
  ] as const) {
    requireCondition(
      Array.isArray(required) &&
        required.length > 0 &&
        new Set(required).size === required.length &&
        required.every(
          (id) =>
            ids.has(id) &&
            config.participants.find((p) => p.id === id)!.permissions.includes(permission),
        ),
      "REQUIRED_PARTICIPANTS_INVALID",
    );
  }
  return {
    protocolVersion: 1,
    config: clone(config),
    version: 0,
    stage: "COLLECTING",
    contributions: [],
    syntheses: [],
    synthesisId: null,
    confirmations: [],
    outcome: null,
    appliedCommandIds: [],
  };
}

export function contributionStatus(session: Session) {
  const missing = session.config.requiredContributorIds.flatMap((participantId) =>
    session.config.categories
      .filter(
        (category) =>
          category.required &&
          !session.contributions.some(
            (c) => c.participantId === participantId && c.categoryId === category.id,
          ),
      )
      .map((category) => ({ participantId, categoryId: category.id })),
  );
  const missingParticipants = session.config.requiredContributorIds.filter(
    (id) => !session.contributions.some((c) => c.participantId === id),
  );
  return {
    complete: missing.length === 0 && missingParticipants.length === 0,
    missing,
    missingParticipants,
  };
}

export function currentSynthesis(session: Session): Synthesis | null {
  return session.syntheses.find((s) => s.id === session.synthesisId) ?? null;
}

/** Validate one command. Hosts authenticate actorId and atomically persist against expectedVersion. */
export function decide(
  session: Session,
  command: Command,
  selectionPolicy?: SelectionPolicy,
): Event[] {
  requireCondition(validId(command.id), "COMMAND_INVALID");
  // Idempotent retries do not cause a second transition, even after the version advances.
  if (session.appliedCommandIds.includes(command.id)) {
    return [];
  }
  requireCondition(command.expectedVersion === session.version, "VERSION_CONFLICT");
  requireCondition(
    validText(command.at, 1, 40) &&
      Number.isFinite(Date.parse(command.at)) &&
      /Z$/.test(command.at),
    "TIMESTAMP_INVALID",
  );
  const actor = session.config.participants.find((p) => p.id === command.actorId);
  requireCondition(actor, "ACTOR_UNKNOWN");
  const permission: Permission =
    command.type === "SYNTHESIZE"
      ? "SYNTHESIZE"
      : command.type === "CONTRIBUTE"
        ? "CONTRIBUTE"
        : command.type === "CONFIRM"
          ? "CONFIRM"
          : command.type === "SELECT"
            ? "SELECT"
            : command.type === "REOPEN"
              ? "REOPEN"
              : "CLOSE";
  requireCondition(actor.permissions.includes(permission), "ACTOR_FORBIDDEN");
  if (command.type !== "REOPEN") {
    requireCondition(
      !["CLOSED", "CANCELLED", "OPTION_SELECTED"].includes(session.stage),
      "SESSION_TERMINAL",
    );
  }
  switch (command.type) {
    case "CONTRIBUTE": {
      requireCondition(collectionAllowed(session.stage), "STAGE_INVALID");
      const contribution = command.contribution;
      const category = session.config.categories.find((c) => c.id === contribution.categoryId);
      requireCondition(
        category &&
          validId(contribution.id) &&
          contribution.participantId === actor.id &&
          validText(contribution.text, category.minimumLength, 2000),
        "CONTRIBUTION_INVALID",
      );
      requireCondition(session.contributions.length < 512, "CONTRIBUTION_LIMIT");
      requireCondition(
        !session.contributions.some((c) => c.id === contribution.id),
        "CONTRIBUTION_DUPLICATE",
      );
      break;
    }
    case "SYNTHESIZE": {
      const modificationRequested = session.confirmations.some(
        (c) => c.synthesisId === session.synthesisId && c.decision === "MODIFY",
      );
      requireCondition(
        synthesisAllowed(session.stage, Boolean(session.synthesisId), modificationRequested),
        "STAGE_INVALID",
      );
      requireCondition(contributionStatus(session).complete, "CONTRIBUTIONS_INCOMPLETE");
      const errors = validateSynthesis(command.synthesis, session);
      requireCondition(errors.length === 0, errors[0] ?? "SYNTHESIS_INVALID");
      requireCondition(
        !session.syntheses.some((s) => s.id === command.synthesis.id),
        "SYNTHESIS_DUPLICATE",
      );
      break;
    }
    case "CONFIRM":
      requireCondition(confirmationAllowed(session.stage), "STAGE_INVALID");
      requireCondition(command.synthesisId === session.synthesisId, "SYNTHESIS_STALE");
      requireCondition(
        ["CONFIRM", "MODIFY", "ABSTAIN", "DISSENT"].includes(command.decision) &&
          typeof command.detail === "string" &&
          command.detail.length <= 2000 &&
          (["CONFIRM", "ABSTAIN"].includes(command.decision) ||
            validText(command.detail, 10, 2000)),
        "CONFIRMATION_INVALID",
      );
      break;
    case "SELECT": {
      requireCondition(session.stage === "OPTIONS_READY", "OPTIONS_NOT_READY");
      requireCondition(command.synthesisId === session.synthesisId, "SYNTHESIS_STALE");
      const option = currentSynthesis(session)?.options.find((o) => o.id === command.optionId);
      requireCondition(option, "OPTION_INVALID");
      const veto = selectionPolicy?.(clone(session), clone(actor), clone(option));
      requireCondition(veto === undefined || veto === null, veto ?? "SELECTION_DENIED");
      break;
    }
    case "CLOSE":
    case "CANCEL":
      requireCondition(validText(command.reason, 10, 2000), "REASON_INVALID");
      break;
    case "REOPEN":
      requireCondition(session.stage !== "CANCELLED", "SESSION_TERMINAL");
      requireCondition(session.stage !== "COLLECTING", "STAGE_INVALID");
      requireCondition(validText(command.reason, 10, 2000), "REASON_INVALID");
      break;
    default:
      throw new DeliberationError("COMMAND_INVALID");
  }
  return [
    {
      protocolVersion: 1,
      sessionId: session.config.id,
      version: session.version + 1,
      command: clone(command),
    },
  ];
}

/** Project trusted, accepted events; host policy is never re-run during replay. */
export function apply(session: Session, event: Event): Session {
  requireCondition(
    event.protocolVersion === 1 && event.sessionId === session.config.id,
    "EVENT_INVALID",
  );
  requireCondition(
    event.version === session.version + 1 &&
      event.command.expectedVersion === session.version &&
      !session.appliedCommandIds.includes(event.command.id),
    "EVENT_SEQUENCE_INVALID",
  );
  const next = clone(session);
  const command = clone(event.command);
  switch (command.type) {
    case "CONTRIBUTE":
      next.contributions.push(command.contribution);
      break;
    case "SYNTHESIZE":
      next.syntheses.push(command.synthesis);
      next.synthesisId = command.synthesis.id;
      next.stage = "AWAITING_CONFIRMATION";
      break;
    case "CONFIRM": {
      next.confirmations = next.confirmations.filter(
        (c) => c.participantId !== command.actorId || c.synthesisId !== command.synthesisId,
      );
      next.confirmations.push({
        participantId: command.actorId,
        synthesisId: command.synthesisId,
        decision: command.decision,
        detail: command.detail,
      });
      next.stage = confirmationsReady(
        next.config.requiredConfirmerIds,
        next.confirmations.filter((c) => c.synthesisId === next.synthesisId),
      )
        ? "OPTIONS_READY"
        : "AWAITING_CONFIRMATION";
      break;
    }
    case "SELECT":
      next.stage = "OPTION_SELECTED";
      next.outcome = {
        kind: "SELECTED",
        optionId: command.optionId,
        reason: "",
        actorId: command.actorId,
      };
      break;
    case "CLOSE":
    case "CANCEL":
      next.stage = command.type === "CLOSE" ? "CLOSED" : "CANCELLED";
      next.outcome = {
        kind: command.type === "CLOSE" ? "NO_AGREEMENT" : "CANCELLED",
        optionId: null,
        reason: command.reason,
        actorId: command.actorId,
      };
      break;
    case "REOPEN":
      next.stage = "COLLECTING";
      next.synthesisId = null;
      next.outcome = null;
      break;
    default:
      throw new DeliberationError("EVENT_INVALID");
  }
  next.version = event.version;
  next.appliedCommandIds.push(command.id);
  return next;
}

export function project(config: SessionConfig, events: readonly Event[]): Session {
  return events.reduce(apply, createSession(config));
}

/** E/C/S is one optional template. Hosts can define any taxonomy. */
export const ecsCategories = [
  { id: "excitement", required: true, requiresResolution: false, minimumLength: 10 },
  { id: "concern", required: true, requiresResolution: true, minimumLength: 10 },
  { id: "suggestion", required: true, requiresResolution: false, minimumLength: 10 },
] satisfies SessionConfig["categories"];
