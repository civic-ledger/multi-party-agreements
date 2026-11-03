// SPDX-License-Identifier: AGPL-3.0-only
import {
  acceptAgreement,
  invalidateAgreement,
  proposeAgreement,
  type Agreement,
} from "./agreements.ts";
import { validId, validText } from "./validation.ts";

export type DonorParty = {
  id: string;
  name: string;
  role: "COORDINATOR" | "DONOR" | "RECIPIENT" | "VERIFIER";
};
export type CoordinationConfig = {
  id: string;
  title: string;
  outcome: string;
  currency: string;
  targetMinor: number;
  parties: DonorParty[];
  fundingRule: "ALL_OR_NOTHING";
};
export type PledgeStatus =
  | "INTENTION"
  | "CONDITIONAL_OFFER"
  | "ACCEPTED_COMMITMENT"
  | "RESERVED_FUNDS"
  | "DELIVERED"
  | "EXPIRED"
  | "WITHDRAWN";
export type Pledge = {
  id: string;
  donorId: string;
  revision: number;
  amountMinor: number;
  description: string;
  status: PledgeStatus;
  expiresAt: string | null;
  conditions: {
    id: string;
    text: string;
    verification: { actorId: string; evidence: string; at: string } | null;
  }[];
  dependencies: { id: string; revision: number }[];
  needsReview: boolean;
  reservation: {
    evidence: string;
    declaredAt: string;
    verifiedBy: string | null;
    verifiedAt: string | null;
  } | null;
  delivery: {
    evidence: string;
    declaredAt: string;
    receivedBy: string | null;
    receivedAt: string | null;
  } | null;
};
export type Impact = {
  id: string;
  pledgeId: string;
  at: string;
  reason: string;
  affectedPartyIds: string[];
  dependentPledgeIds: string[];
  acknowledgedBy: string[];
};
export type Coordination = {
  config: CoordinationConfig;
  version: number;
  pledges: Pledge[];
  agreement: Agreement | null;
  agreementPledgeSnapshots: Pledge[];
  agreementHistory: Agreement[];
  impacts: Impact[];
  appliedCommandIds: string[];
};
type Envelope = { id: string; actorId: string; expectedVersion: number; at: string };
type Offer = {
  amountMinor: number;
  description: string;
  expiresAt: string | null;
  conditions: { id: string; text: string }[];
  dependsOnPledgeIds: string[];
};
export type CoordinationCommand = Envelope &
  (
    | { type: "ANNOUNCE_INTENTION"; pledgeId: string; offer: Offer }
    | { type: "PUBLISH_OFFER" | "REVISE_OFFER"; pledgeId: string; offer: Offer }
    | { type: "ACCEPT_OFFER" | "WITHDRAW_OFFER" | "REVIEW_DEPENDENCIES"; pledgeId: string }
    | { type: "VERIFY_CONDITION"; pledgeId: string; conditionId: string; evidence: string }
    | { type: "DECLARE_RESERVATION" | "DECLARE_DELIVERY"; pledgeId: string; evidence: string }
    | { type: "VERIFY_RESERVATION" | "CONFIRM_DELIVERY"; pledgeId: string }
    | { type: "PROPOSE_AGREEMENT"; agreementId: string; pledgeIds: string[]; terms: string }
    | { type: "ACCEPT_AGREEMENT"; agreementRevision: number }
    | { type: "ACKNOWLEDGE_CHANGE"; impactId: string }
    | { type: "RECONCILE_EXPIRY" }
  );
export type CoordinationEvent = {
  protocolVersion: 1;
  sessionId: string;
  version: number;
  command: CoordinationCommand;
};
export class CoordinationError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
const check: (condition: unknown, code: string) => asserts condition = (condition, code) => {
  if (!condition) {
    throw new CoordinationError(code);
  }
};
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const instant = (value: string) => /Z$/.test(value) && Number.isFinite(Date.parse(value));
const living = (pledge: Pledge, at: string) =>
  !["EXPIRED", "WITHDRAWN"].includes(pledge.status) &&
  (pledge.status === "DELIVERED" ||
    !pledge.expiresAt ||
    Date.parse(pledge.expiresAt) > Date.parse(at));
const financial = (pledge: Pledge) =>
  ["ACCEPTED_COMMITMENT", "RESERVED_FUNDS", "DELIVERED"].includes(pledge.status);

export function createCoordination(config: CoordinationConfig): Coordination {
  check(
    validId(config.id) &&
      validText(config.title, 1, 180) &&
      validText(config.outcome, 10, 3000) &&
      /^[A-Z]{3}$/.test(config.currency) &&
      Number.isSafeInteger(config.targetMinor) &&
      config.targetMinor > 0 &&
      config.targetMinor <= 1_000_000_000_000 &&
      config.fundingRule === "ALL_OR_NOTHING",
    "COORDINATION_INVALID",
  );
  check(
    Array.isArray(config.parties) &&
      config.parties.length >= 4 &&
      config.parties.length <= 64 &&
      new Set(config.parties.map((p) => p.id)).size === config.parties.length &&
      config.parties.every(
        (p) =>
          validId(p.id) &&
          p.id !== "system-expiry" &&
          validText(p.name, 1, 100) &&
          ["COORDINATOR", "DONOR", "RECIPIENT", "VERIFIER"].includes(p.role),
      ),
    "PARTIES_INVALID",
  );
  for (const role of ["COORDINATOR", "RECIPIENT", "VERIFIER"]) {
    check(config.parties.filter((p) => p.role === role).length === 1, "PARTIES_INVALID");
  }
  check(
    config.parties.some((p) => p.role === "DONOR"),
    "PARTIES_INVALID",
  );
  return {
    config: copy(config),
    version: 0,
    pledges: [],
    agreement: null,
    agreementPledgeSnapshots: [],
    agreementHistory: [],
    impacts: [],
    appliedCommandIds: [],
  };
}
function role(state: Coordination, actorId: string, expected: DonorParty["role"]) {
  check(
    state.config.parties.some((p) => p.id === actorId && p.role === expected),
    "PARTY_FORBIDDEN",
  );
}
function find(state: Coordination, pledgeId: string): Pledge {
  const pledge = state.pledges.find((p) => p.id === pledgeId);
  check(pledge, "PLEDGE_NOT_FOUND");
  return pledge;
}
function requireLive(pledge: Pledge, at: string) {
  check(living(pledge, at), "PLEDGE_NOT_CURRENT");
  check(!pledge.needsReview, "DEPENDENCY_REVIEW_REQUIRED");
}
function validateOffer(
  state: Coordination,
  offer: Offer,
  command: CoordinationCommand,
  intention = false,
) {
  check(
    offer &&
      Number.isSafeInteger(offer.amountMinor) &&
      offer.amountMinor >= (intention ? 0 : 1) &&
      offer.amountMinor <= 1_000_000_000_000 &&
      validText(offer.description, 10, 2000),
    "OFFER_INVALID",
  );
  check(
    (intention && offer.expiresAt === null) ||
      (typeof offer.expiresAt === "string" &&
        instant(offer.expiresAt) &&
        Date.parse(offer.expiresAt) > Date.parse(command.at)),
    "EXPIRY_INVALID",
  );
  check(
    Array.isArray(offer.conditions) &&
      offer.conditions.length <= 16 &&
      new Set(offer.conditions.map((c) => c.id)).size === offer.conditions.length &&
      offer.conditions.every((c) => validId(c.id) && validText(c.text, 10, 2000)),
    "CONDITIONS_INVALID",
  );
  check(
    Array.isArray(offer.dependsOnPledgeIds) &&
      offer.dependsOnPledgeIds.length <= 64 &&
      new Set(offer.dependsOnPledgeIds).size === offer.dependsOnPledgeIds.length,
    "DEPENDENCIES_INVALID",
  );
  const pledgeId = "pledgeId" in command ? command.pledgeId : "";
  const reaches = (id: string, seen = new Set<string>()): boolean => {
    if (id === pledgeId) {
      return true;
    }
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return find(state, id).dependencies.some((ref) => reaches(ref.id, seen));
  };
  for (const id of offer.dependsOnPledgeIds) {
    const dependency = find(state, id);
    check(
      living(dependency, command.at) && !dependency.needsReview && !reaches(id),
      "DEPENDENCIES_INVALID",
    );
  }
}

export function decideCoordination(
  state: Coordination,
  command: CoordinationCommand,
): CoordinationEvent[] {
  check(validId(command.id) && instant(command.at), "COMMAND_INVALID");
  if (state.appliedCommandIds.includes(command.id)) {
    return [];
  }
  check(command.expectedVersion === state.version, "VERSION_CONFLICT");
  if (command.type === "RECONCILE_EXPIRY") {
    check(command.actorId === "system-expiry", "PARTY_FORBIDDEN");
    if (
      !state.pledges.some(
        (p) =>
          !["DELIVERED", "WITHDRAWN", "EXPIRED"].includes(p.status) &&
          p.expiresAt &&
          Date.parse(p.expiresAt) <= Date.parse(command.at),
      )
    ) {
      return [];
    }
  } else {
    check(
      state.config.parties.some((p) => p.id === command.actorId),
      "PARTY_FORBIDDEN",
    );
  }
  const pledge =
    "pledgeId" in command && command.type !== "ANNOUNCE_INTENTION"
      ? find(state, command.pledgeId)
      : null;
  switch (command.type) {
    case "ANNOUNCE_INTENTION":
      role(state, command.actorId, "DONOR");
      check(
        validId(command.pledgeId) && !state.pledges.some((p) => p.id === command.pledgeId),
        "PLEDGE_DUPLICATE",
      );
      check(state.pledges.length < 256, "PLEDGE_LIMIT");
      validateOffer(state, command.offer, command, true);
      break;
    case "PUBLISH_OFFER":
    case "REVISE_OFFER":
      check(pledge!.donorId === command.actorId, "PARTY_FORBIDDEN");
      check(pledge!.status !== "DELIVERED", "DELIVERY_FINAL");
      if (command.type === "PUBLISH_OFFER") {
        check(pledge!.status === "INTENTION", "PLEDGE_STAGE_INVALID");
      }
      validateOffer(state, command.offer, command);
      break;
    case "ACCEPT_OFFER":
      role(state, command.actorId, "RECIPIENT");
      requireLive(pledge!, command.at);
      check(pledge!.status === "CONDITIONAL_OFFER", "PLEDGE_STAGE_INVALID");
      break;
    case "WITHDRAW_OFFER":
      check(pledge!.donorId === command.actorId, "PARTY_FORBIDDEN");
      check(
        !["DELIVERED", "WITHDRAWN", "EXPIRED"].includes(pledge!.status),
        "PLEDGE_STAGE_INVALID",
      );
      break;
    case "REVIEW_DEPENDENCIES":
      check(pledge!.donorId === command.actorId, "PARTY_FORBIDDEN");
      check(pledge!.needsReview && living(pledge!, command.at), "PLEDGE_STAGE_INVALID");
      check(
        pledge!.dependencies.every((ref) => {
          const dependency = find(state, ref.id);
          return living(dependency, command.at) && !dependency.needsReview;
        }),
        "DEPENDENCIES_INVALID",
      );
      break;
    case "VERIFY_CONDITION":
      role(state, command.actorId, "VERIFIER");
      requireLive(pledge!, command.at);
      check(
        ["CONDITIONAL_OFFER", "ACCEPTED_COMMITMENT"].includes(pledge!.status),
        "PLEDGE_STAGE_INVALID",
      );
      check(
        pledge!.conditions.some((c) => c.id === command.conditionId) &&
          validText(command.evidence, 10, 2000),
        "VERIFICATION_INVALID",
      );
      break;
    case "DECLARE_RESERVATION":
      check(pledge!.donorId === command.actorId, "PARTY_FORBIDDEN");
      requireLive(pledge!, command.at);
      check(pledge!.status === "ACCEPTED_COMMITMENT", "PLEDGE_STAGE_INVALID");
      check(
        pledge!.conditions.every((c) => c.verification),
        "CONDITIONS_UNVERIFIED",
      );
      check(validText(command.evidence, 10, 2000), "EVIDENCE_INVALID");
      break;
    case "VERIFY_RESERVATION":
      role(state, command.actorId, "VERIFIER");
      requireLive(pledge!, command.at);
      check(pledge!.status === "ACCEPTED_COMMITMENT" && pledge!.reservation, "RESERVATION_MISSING");
      check(
        pledge!.conditions.every((c) => c.verification),
        "CONDITIONS_UNVERIFIED",
      );
      break;
    case "DECLARE_DELIVERY":
      check(pledge!.donorId === command.actorId, "PARTY_FORBIDDEN");
      requireLive(pledge!, command.at);
      check(pledge!.status === "RESERVED_FUNDS", "PLEDGE_STAGE_INVALID");
      check(
        allocationStatus(state, command.at).ready &&
          state.agreement!.references.some(
            (ref) => ref.id === pledge!.id && ref.revision === pledge!.revision,
          ),
        "ALLOCATION_NOT_READY",
      );
      check(validText(command.evidence, 10, 2000), "EVIDENCE_INVALID");
      break;
    case "CONFIRM_DELIVERY":
      // Receipt is a fact, even if acknowledgment arrives after the availability window.
      // The allocation gate already ran when the donor declared this delivery.
      role(state, command.actorId, "RECIPIENT");
      check(
        ["RESERVED_FUNDS", "EXPIRED", "WITHDRAWN"].includes(pledge!.status) && pledge!.delivery,
        "DELIVERY_MISSING",
      );
      break;
    case "PROPOSE_AGREEMENT": {
      role(state, command.actorId, "COORDINATOR");
      check(
        validId(command.agreementId) && validText(command.terms, 10, 8000),
        "AGREEMENT_INVALID",
      );
      check(
        Array.isArray(command.pledgeIds) &&
          command.pledgeIds.length > 0 &&
          new Set(command.pledgeIds).size === command.pledgeIds.length,
        "AGREEMENT_INVALID",
      );
      for (const id of command.pledgeIds) {
        const included = find(state, id);
        requireLive(included, command.at);
        check(financial(included), "OFFER_NOT_ACCEPTED");
      }
      break;
    }
    case "ACCEPT_AGREEMENT":
      check(state.agreement, "AGREEMENT_MISSING");
      for (const ref of state.agreement.references) {
        const included = find(state, ref.id);
        requireLive(included, command.at);
        check(included.revision === ref.revision && financial(included), "AGREEMENT_STALE");
      }
      acceptAgreement(state.agreement, command.actorId, command.agreementRevision, command.at);
      break;
    case "ACKNOWLEDGE_CHANGE":
      check(
        state.impacts.some(
          (impact) =>
            impact.id === command.impactId && impact.affectedPartyIds.includes(command.actorId),
        ),
        "IMPACT_INVALID",
      );
      break;
    case "RECONCILE_EXPIRY":
      break;
    default:
      throw new CoordinationError("COMMAND_INVALID");
  }
  return [
    {
      protocolVersion: 1,
      sessionId: state.config.id,
      version: state.version + 1,
      command: copy(command),
    },
  ];
}
function invalidate(state: Coordination, affectedPledgeIds: string[]) {
  if (
    state.agreement &&
    state.agreement.references.some((ref) => affectedPledgeIds.includes(ref.id))
  ) {
    state.agreementHistory.push(copy(state.agreement));
    state.agreement = invalidateAgreement(state.agreement);
  }
}
function changed(
  state: Coordination,
  pledgeId: string,
  command: CoordinationCommand,
  reason: string,
) {
  const dependent = new Set<string>();
  const queue = [pledgeId];
  while (queue.length) {
    const source = queue.shift()!;
    for (const p of state.pledges) {
      if (
        p.id !== pledgeId &&
        p.status !== "DELIVERED" &&
        p.dependencies.some((ref) => ref.id === source) &&
        !dependent.has(p.id)
      ) {
        dependent.add(p.id);
        p.needsReview = true;
        queue.push(p.id);
      }
    }
  }
  const parties = state.config.parties
    .filter((p) => ["COORDINATOR", "RECIPIENT", "VERIFIER"].includes(p.role))
    .map((p) => p.id);
  parties.push(
    find(state, pledgeId).donorId,
    ...[...dependent].map((id) => find(state, id).donorId),
  );
  if (state.agreement?.references.some((ref) => ref.id === pledgeId || dependent.has(ref.id))) {
    parties.push(...state.agreement.requiredPartyIds);
  }
  invalidate(state, [pledgeId, ...dependent]);
  state.impacts.push({
    id: `${command.id}:${pledgeId}`,
    pledgeId,
    at: command.at,
    reason,
    affectedPartyIds: [...new Set(parties)],
    dependentPledgeIds: [...dependent],
    acknowledgedBy: [],
  });
}
export function applyCoordination(state: Coordination, event: CoordinationEvent): Coordination {
  check(
    event.protocolVersion === 1 &&
      event.sessionId === state.config.id &&
      event.version === state.version + 1 &&
      event.command.expectedVersion === state.version,
    "EVENT_INVALID",
  );
  const next = copy(state),
    command = event.command;
  const pledge =
    "pledgeId" in command ? next.pledges.find((p) => p.id === command.pledgeId) : undefined;
  switch (command.type) {
    case "ANNOUNCE_INTENTION":
      next.pledges.push({
        id: command.pledgeId,
        donorId: command.actorId,
        revision: 1,
        amountMinor: command.offer.amountMinor,
        description: command.offer.description,
        status: "INTENTION",
        expiresAt: command.offer.expiresAt,
        conditions: command.offer.conditions.map((c) => ({
          id: c.id,
          text: c.text,
          verification: null,
        })),
        dependencies: command.offer.dependsOnPledgeIds.map((id) => ({
          id,
          revision: find(next, id).revision,
        })),
        needsReview: false,
        reservation: null,
        delivery: null,
      });
      break;
    case "PUBLISH_OFFER":
    case "REVISE_OFFER":
      Object.assign(pledge!, {
        amountMinor: command.offer.amountMinor,
        description: command.offer.description,
        expiresAt: command.offer.expiresAt,
        conditions: command.offer.conditions.map((c) => ({
          id: c.id,
          text: c.text,
          verification: null,
        })),
        revision: pledge!.revision + 1,
        status: "CONDITIONAL_OFFER",
        dependencies: command.offer.dependsOnPledgeIds.map((id) => ({
          id,
          revision: find(next, id).revision,
        })),
        needsReview: false,
        reservation: null,
        delivery: null,
      });
      changed(
        next,
        pledge!.id,
        command,
        command.type === "PUBLISH_OFFER"
          ? "Intention became a conditional offer; it is not yet an accepted commitment."
          : "Offer terms changed. Dependent positions and agreement acceptances need review.",
      );
      break;
    case "ACCEPT_OFFER":
      pledge!.status = "ACCEPTED_COMMITMENT";
      break;
    case "WITHDRAW_OFFER":
      pledge!.status = "WITHDRAWN";
      changed(
        next,
        pledge!.id,
        command,
        "The donor withdrew this offer. It no longer covers the outcome.",
      );
      break;
    case "REVIEW_DEPENDENCIES":
      pledge!.dependencies = pledge!.dependencies.map((ref) => ({
        id: ref.id,
        revision: find(next, ref.id).revision,
      }));
      pledge!.needsReview = false;
      pledge!.revision++;
      if (pledge!.status !== "INTENTION") {
        pledge!.status = "CONDITIONAL_OFFER";
      }
      pledge!.conditions.forEach((c) => {
        c.verification = null;
      });
      pledge!.reservation = null;
      pledge!.delivery = null;
      changed(
        next,
        pledge!.id,
        command,
        "The donor reviewed dependencies and renewed the offer; fresh recipient acceptance is required.",
      );
      break;
    case "VERIFY_CONDITION":
      pledge!.conditions.find((c) => c.id === command.conditionId)!.verification = {
        actorId: command.actorId,
        evidence: command.evidence,
        at: command.at,
      };
      break;
    case "DECLARE_RESERVATION":
      pledge!.reservation = {
        evidence: command.evidence,
        declaredAt: command.at,
        verifiedBy: null,
        verifiedAt: null,
      };
      break;
    case "VERIFY_RESERVATION":
      pledge!.reservation!.verifiedBy = command.actorId;
      pledge!.reservation!.verifiedAt = command.at;
      pledge!.status = "RESERVED_FUNDS";
      break;
    case "DECLARE_DELIVERY":
      pledge!.delivery = {
        evidence: command.evidence,
        declaredAt: command.at,
        receivedBy: null,
        receivedAt: null,
      };
      break;
    case "CONFIRM_DELIVERY":
      pledge!.delivery!.receivedBy = command.actorId;
      pledge!.delivery!.receivedAt = command.at;
      pledge!.status = "DELIVERED";
      pledge!.needsReview = false;
      break;
    case "PROPOSE_AGREEMENT": {
      if (next.agreement) {
        next.agreementHistory.push(copy(next.agreement));
      }
      const recipient = next.config.parties.find((p) => p.role === "RECIPIENT")!;
      next.agreement = proposeAgreement({
        id: next.agreement?.id || command.agreementId,
        revision: (next.agreement?.revision || 0) + 1,
        terms: command.terms,
        references: command.pledgeIds.map((id) => ({ id, revision: find(next, id).revision })),
        requiredPartyIds: [
          ...new Set([recipient.id, ...command.pledgeIds.map((id) => find(next, id).donorId)]),
        ],
      });
      next.agreementPledgeSnapshots = command.pledgeIds.map((id) => copy(find(next, id)));
      break;
    }
    case "ACCEPT_AGREEMENT":
      next.agreement = acceptAgreement(
        next.agreement!,
        command.actorId,
        command.agreementRevision,
        command.at,
      );
      break;
    case "ACKNOWLEDGE_CHANGE": {
      const impact = next.impacts.find((row) => row.id === command.impactId)!;
      if (!impact.acknowledgedBy.includes(command.actorId)) {
        impact.acknowledgedBy.push(command.actorId);
      }
      break;
    }
    case "RECONCILE_EXPIRY":
      for (const p of next.pledges) {
        if (
          !["DELIVERED", "WITHDRAWN", "EXPIRED"].includes(p.status) &&
          p.expiresAt &&
          Date.parse(p.expiresAt) <= Date.parse(command.at)
        ) {
          p.status = "EXPIRED";
          changed(
            next,
            p.id,
            command,
            "The availability deadline passed. This offer or reservation no longer covers the outcome.",
          );
        }
      }
      break;
  }
  next.version = event.version;
  next.appliedCommandIds.push(command.id);
  return next;
}
export function projectCoordination(
  config: CoordinationConfig,
  events: readonly CoordinationEvent[],
) {
  return events.reduce(applyCoordination, createCoordination(config));
}
export function fundingSummary(state: Coordination, at: string) {
  const sum = (status: PledgeStatus) =>
    state.pledges
      .filter((p) => p.status === status && living(p, at) && !p.needsReview)
      .reduce((total, p) => total + p.amountMinor, 0);
  const intentions = sum("INTENTION"),
    conditionalOffers = sum("CONDITIONAL_OFFER"),
    accepted = sum("ACCEPTED_COMMITMENT"),
    reserved = sum("RESERVED_FUNDS"),
    delivered = sum("DELIVERED");
  return {
    intentions,
    conditionalOffers,
    accepted,
    reserved,
    delivered,
    verifiedCoverage: reserved + delivered,
    remaining: Math.max(0, state.config.targetMinor - reserved - delivered),
  };
}
export function allocationStatus(state: Coordination, at: string) {
  const agreement = state.agreement;
  const included = agreement
    ? agreement.references.map((ref) =>
        state.pledges.find((p) => p.id === ref.id && p.revision === ref.revision),
      )
    : [];
  const current =
    included.length > 0 &&
    included.every((p) => p && living(p, at) && !p.needsReview && financial(p));
  const verifiedMinor = included
    .filter((p): p is Pledge =>
      Boolean(
        p && living(p, at) && !p.needsReview && ["RESERVED_FUNDS", "DELIVERED"].includes(p.status),
      ),
    )
    .reduce((sum, p) => sum + p.amountMinor, 0);
  return {
    ready: agreement?.status === "ACTIVE" && current && verifiedMinor >= state.config.targetMinor,
    verifiedMinor,
    agreementCurrent: Boolean(current && agreement?.status !== "NEEDS_RECONFIRMATION"),
    delivered: included.length > 0 && included.every((p) => p?.status === "DELIVERED"),
  };
}
