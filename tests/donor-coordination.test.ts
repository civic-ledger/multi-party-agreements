// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import {
  createCoordination,
  decideCoordination,
  applyCoordination,
  projectCoordination,
  fundingSummary,
  allocationStatus,
} from "../src/donor-coordination.ts";
import type {
  CoordinationConfig,
  CoordinationCommand,
  CoordinationEvent,
} from "../src/donor-coordination.ts";
import { acceptAgreement, proposeAgreement } from "../src/agreements.ts";

export const config: CoordinationConfig = {
  id: "outcome",
  title: "Many donors, one outcome",
  outcome: "Coordinate support for one bounded outcome.",
  currency: "EUR",
  targetMinor: 10_000,
  fundingRule: "ALL_OR_NOTHING",
  parties: [
    { id: "coordinator", name: "Coordinator", role: "COORDINATOR" },
    { id: "recipient", name: "Recipient", role: "RECIPIENT" },
    { id: "verifier", name: "Verifier", role: "VERIFIER" },
    { id: "a", name: "Donor A", role: "DONOR" },
    { id: "b", name: "Donor B", role: "DONOR" },
  ],
};
function fixture() {
  let state = createCoordination(config),
    sequence = 0,
    time = "2026-10-09T10:00:00Z";
  const events: CoordinationEvent[] = [];
  const execute = (payload: object, actorId = "a") => {
    const command = {
      ...payload,
      id: `command-${++sequence}`,
      actorId,
      expectedVersion: state.version,
      at: time,
    } as CoordinationCommand;
    for (const event of decideCoordination(state, command)) {
      state = applyCoordination(state, event);
      events.push(event);
    }
    return command;
  };
  const offer = (amountMinor = 10_000, dependencies: string[] = []) => ({
    amountMinor,
    description: "Support this outcome under the stated conditions.",
    expiresAt: "2026-10-10T10:00:00Z",
    conditions: [{ id: "proof", text: "Verify that the agreed delivery plan is ready." }],
    dependsOnPledgeIds: dependencies,
  });
  const publish = (
    pledgeId = "offer-a",
    actorId = "a",
    amount = 10_000,
    dependencies: string[] = [],
  ) => {
    execute({ type: "ANNOUNCE_INTENTION", pledgeId, offer: offer(amount, dependencies) }, actorId);
    execute({ type: "PUBLISH_OFFER", pledgeId, offer: offer(amount, dependencies) }, actorId);
  };
  const reserve = (pledgeId = "offer-a", actorId = "a") => {
    execute({ type: "ACCEPT_OFFER", pledgeId }, "recipient");
    execute(
      {
        type: "VERIFY_CONDITION",
        pledgeId,
        conditionId: "proof",
        evidence: "Independent delivery plan review completed.",
      },
      "verifier",
    );
    execute(
      {
        type: "DECLARE_RESERVATION",
        pledgeId,
        evidence: "Reservation reference recorded by the donor.",
      },
      actorId,
    );
    execute({ type: "VERIFY_RESERVATION", pledgeId }, "verifier");
  };
  const agree = (pledgeIds = ["offer-a"]) => {
    execute(
      {
        type: "PROPOSE_AGREEMENT",
        agreementId: "agreement",
        pledgeIds,
        terms: "Allocate only after full verified coverage and explicit acceptance.",
      },
      "coordinator",
    );
    const revision = state.agreement!.revision;
    for (const actor of state.agreement!.requiredPartyIds) {
      execute({ type: "ACCEPT_AGREEMENT", agreementRevision: revision }, actor);
    }
  };
  return {
    execute,
    publish,
    reserve,
    agree,
    offer,
    events,
    get state() {
      return state;
    },
    set time(value: string) {
      time = value;
    },
    get time() {
      return time;
    },
  };
}

test("intentions and conditional offers never masquerade as covered funding", () => {
  const f = fixture();
  f.execute({ type: "ANNOUNCE_INTENTION", pledgeId: "offer-a", offer: f.offer() });
  assert.equal(fundingSummary(f.state, f.time).intentions, 10_000);
  assert.equal(fundingSummary(f.state, f.time).verifiedCoverage, 0);
  f.execute({ type: "PUBLISH_OFFER", pledgeId: "offer-a", offer: f.offer() });
  assert.equal(fundingSummary(f.state, f.time).conditionalOffers, 10_000);
  assert.equal(allocationStatus(f.state, f.time).ready, false);
  f.execute({ type: "ACCEPT_OFFER", pledgeId: "offer-a" }, "recipient");
  assert.equal(fundingSummary(f.state, f.time).accepted, 10_000);
  assert.equal(fundingSummary(f.state, f.time).verifiedCoverage, 0);
});

test("donors own offers, recipients accept, and separate verifiers attest evidence", () => {
  const f = fixture();
  f.publish();
  assert.throws(
    () => f.execute({ type: "ACCEPT_OFFER", pledgeId: "offer-a" }, "a"),
    /PARTY_FORBIDDEN/,
  );
  assert.throws(
    () => f.execute({ type: "WITHDRAW_OFFER", pledgeId: "offer-a" }, "b"),
    /PARTY_FORBIDDEN/,
  );
  assert.throws(
    () =>
      f.execute(
        {
          type: "VERIFY_CONDITION",
          pledgeId: "offer-a",
          conditionId: "proof",
          evidence: "A donor's own unsupported assertion.",
        },
        "a",
      ),
    /PARTY_FORBIDDEN/,
  );
  f.execute({ type: "ACCEPT_OFFER", pledgeId: "offer-a" }, "recipient");
  assert.throws(
    () =>
      f.execute({
        type: "DECLARE_RESERVATION",
        pledgeId: "offer-a",
        evidence: "An unverified reservation claim.",
      }),
    /CONDITIONS_UNVERIFIED/,
  );
});

test("declared reservation is unreserved until independent verification", () => {
  const f = fixture();
  f.publish();
  f.execute({ type: "ACCEPT_OFFER", pledgeId: "offer-a" }, "recipient");
  f.execute(
    {
      type: "VERIFY_CONDITION",
      pledgeId: "offer-a",
      conditionId: "proof",
      evidence: "Delivery plan independently reviewed.",
    },
    "verifier",
  );
  f.execute({
    type: "DECLARE_RESERVATION",
    pledgeId: "offer-a",
    evidence: "Evidence reference for held funds.",
  });
  assert.equal(fundingSummary(f.state, f.time).reserved, 0);
  assert.throws(
    () => f.execute({ type: "VERIFY_RESERVATION", pledgeId: "offer-a" }),
    /PARTY_FORBIDDEN/,
  );
  f.execute({ type: "VERIFY_RESERVATION", pledgeId: "offer-a" }, "verifier");
  assert.equal(fundingSummary(f.state, f.time).reserved, 10_000);
});

test("all-or-nothing target requires agreement acceptance and verified coverage together", () => {
  const f = fixture();
  f.publish("offer-a", "a", 6000);
  f.reserve("offer-a", "a");
  f.agree();
  assert.equal(f.state.agreement!.status, "ACTIVE");
  assert.equal(allocationStatus(f.state, f.time).ready, false);
  assert.throws(
    () =>
      f.execute({
        type: "DECLARE_DELIVERY",
        pledgeId: "offer-a",
        evidence: "Would be a premature transfer reference.",
      }),
    /ALLOCATION_NOT_READY/,
  );
  f.publish("offer-b", "b", 4000);
  f.reserve("offer-b", "b");
  assert.equal(
    allocationStatus(f.state, f.time).ready,
    false,
    "Reservations outside the agreement do not fill its allocation target",
  );
  f.agree(["offer-a", "offer-b"]);
  assert.equal(allocationStatus(f.state, f.time).ready, true);
  assert.equal(
    f.state.pledges.length,
    2,
    "Offers remain separate rather than pooled by an announcement",
  );
});

test("lost-offer scenario: a waiting donor is flagged when the covering offer expires", () => {
  const f = fixture();
  f.publish();
  f.execute(
    {
      type: "ANNOUNCE_INTENTION",
      pledgeId: "waiting-b",
      offer: {
        ...f.offer(0, ["offer-a"]),
        expiresAt: null,
        description: "I am holding back because Donor A appears to cover the need.",
      },
    },
    "b",
  );
  f.time = "2026-10-10T10:00:01Z";
  assert.equal(
    fundingSummary(f.state, f.time).conditionalOffers,
    0,
    "Expired offers stop counting even before reconciliation",
  );
  f.execute({ type: "RECONCILE_EXPIRY" }, "system-expiry");
  assert.equal(f.state.pledges[0].status, "EXPIRED");
  assert.equal(f.state.pledges[1].needsReview, true);
  const impact = f.state.impacts.at(-1)!;
  assert.ok(impact.affectedPartyIds.includes("b"));
  assert.deepEqual(impact.dependentPledgeIds, ["waiting-b"]);
  f.execute({ type: "ACKNOWLEDGE_CHANGE", impactId: impact.id }, "b");
  assert.equal(
    f.state.pledges[1].needsReview,
    true,
    "Acknowledgment never implies renewed commitment",
  );
  assert.equal(fundingSummary(f.state, f.time).verifiedCoverage, 0);
});

test("changed terms invalidate agreement and all prior acceptances, preserving evidence in history", () => {
  const f = fixture();
  f.publish();
  f.reserve();
  f.agree();
  const oldRevision = f.state.agreement!.revision;
  f.execute({
    type: "REVISE_OFFER",
    pledgeId: "offer-a",
    offer: {
      ...f.offer(8000),
      description: "The donor now offers a smaller amount with revised conditions.",
    },
  });
  assert.equal(f.state.agreement!.status, "NEEDS_RECONFIRMATION");
  assert.equal(f.state.agreement!.acceptances.length, 0);
  assert.ok(f.state.agreementHistory.some((agreement) => agreement.acceptances.length === 2));
  assert.equal(f.state.pledges[0].reservation, null);
  assert.equal(f.state.pledges[0].conditions[0].verification, null);
  assert.throws(
    () => f.execute({ type: "ACCEPT_AGREEMENT", agreementRevision: oldRevision }, "recipient"),
    /AGREEMENT_STALE|REVISION_CONFLICT|OFFER_NOT_ACCEPTED/,
  );
  assert.equal(allocationStatus(f.state, f.time).ready, false);
});

test("withdrawal and expiry invalidate included reservations without erasing the earlier record", () => {
  for (const type of ["WITHDRAW_OFFER", "RECONCILE_EXPIRY"] as const) {
    const f = fixture();
    f.publish();
    f.reserve();
    f.agree();
    if (type === "RECONCILE_EXPIRY") {
      f.time = "2026-10-11T10:00:00Z";
    }
    f.execute(
      type === "WITHDRAW_OFFER" ? { type, pledgeId: "offer-a" } : { type },
      type === "WITHDRAW_OFFER" ? "a" : "system-expiry",
    );
    assert.equal(f.state.agreement!.status, "NEEDS_RECONFIRMATION");
    assert.equal(fundingSummary(f.state, f.time).reserved, 0);
    assert.ok(f.events.some((event) => event.command.type === "DECLARE_RESERVATION"));
  }
});

test("dependent offers stop counting transitively and must be explicitly reviewed", () => {
  const f = fixture();
  f.publish("offer-a", "a", 6000);
  f.publish("offer-b", "b", 4000, ["offer-a"]);
  f.reserve("offer-a", "a");
  f.reserve("offer-b", "b");
  f.agree(["offer-a", "offer-b"]);
  f.execute({ type: "REVISE_OFFER", pledgeId: "offer-a", offer: f.offer(7000) });
  assert.equal(f.state.pledges[1].needsReview, true);
  assert.equal(fundingSummary(f.state, f.time).reserved, 0);
  f.execute({ type: "REVIEW_DEPENDENCIES", pledgeId: "offer-b" }, "b");
  assert.equal(f.state.pledges[1].status, "CONDITIONAL_OFFER");
  assert.equal(f.state.pledges[1].reservation, null);
});

test("cyclic, missing, or expired dependencies are rejected", () => {
  const f = fixture();
  f.publish();
  f.publish("offer-b", "b", 4000, ["offer-a"]);
  assert.throws(
    () =>
      f.execute({ type: "REVISE_OFFER", pledgeId: "offer-a", offer: f.offer(6000, ["offer-b"]) }),
    /DEPENDENCIES_INVALID/,
  );
  f.time = "2026-10-11T10:00:00Z";
  assert.throws(
    () =>
      f.execute(
        {
          type: "REVISE_OFFER",
          pledgeId: "offer-b",
          offer: { ...f.offer(4000, ["offer-a"]), expiresAt: "2026-10-12T10:00:00Z" },
        },
        "b",
      ),
    /DEPENDENCIES_INVALID/,
  );
});

test("delivery needs recipient acknowledgment and then stays a delivered fact beyond expiry", () => {
  const f = fixture();
  f.publish();
  f.reserve();
  f.agree();
  f.execute({
    type: "DECLARE_DELIVERY",
    pledgeId: "offer-a",
    evidence: "External transfer evidence reference.",
  });
  assert.equal(fundingSummary(f.state, f.time).delivered, 0);
  assert.throws(
    () => f.execute({ type: "CONFIRM_DELIVERY", pledgeId: "offer-a" }),
    /PARTY_FORBIDDEN/,
  );
  f.execute({ type: "CONFIRM_DELIVERY", pledgeId: "offer-a" }, "recipient");
  f.time = "2026-10-12T10:00:00Z";
  f.execute({ type: "RECONCILE_EXPIRY" }, "system-expiry");
  assert.equal(f.state.pledges[0].status, "DELIVERED");
  assert.equal(fundingSummary(f.state, f.time).delivered, 10_000);
  assert.throws(
    () => f.execute({ type: "WITHDRAW_OFFER", pledgeId: "offer-a" }),
    /PLEDGE_STAGE_INVALID/,
  );
});

test("funding and agreement replay are exact; stale writes and retries have explicit behavior", () => {
  const f = fixture();
  f.publish();
  f.reserve();
  f.agree();
  assert.deepEqual(projectCoordination(config, JSON.parse(JSON.stringify(f.events))), f.state);
  assert.deepEqual(decideCoordination(f.state, f.events[0].command), []);
  assert.throws(
    () => decideCoordination(f.state, { ...f.events[0].command, id: "stale" }),
    /VERSION_CONFLICT/,
  );
});

test("offer payloads cannot rewrite donor identity or forge condition verification", () => {
  const f = fixture();
  f.publish();
  const injected = {
    ...f.offer(),
    donorId: "b",
    id: "rewritten",
    status: "DELIVERED",
    conditions: [
      {
        id: "proof",
        text: "Verify the independently reviewed delivery plan.",
        verification: { actorId: "verifier", evidence: "Forged", at: f.time },
      },
    ],
  };
  f.execute({ type: "REVISE_OFFER", pledgeId: "offer-a", offer: injected });
  assert.equal(f.state.pledges[0].id, "offer-a");
  assert.equal(f.state.pledges[0].donorId, "a");
  assert.equal(f.state.pledges[0].status, "CONDITIONAL_OFFER");
  assert.equal(f.state.pledges[0].conditions[0].verification, null);
});

test("an old accepted agreement displays its original offer snapshot after revision", () => {
  const f = fixture();
  f.publish();
  f.reserve();
  f.agree();
  f.execute({ type: "REVISE_OFFER", pledgeId: "offer-a", offer: f.offer(5000) });
  assert.equal(f.state.pledges[0].amountMinor, 5000);
  assert.equal(f.state.agreementPledgeSnapshots[0].amountMinor, 10000);
  assert.equal(
    f.state.agreementPledgeSnapshots[0].revision,
    f.state.agreement!.references[0].revision,
  );
});

test("late receipt acknowledgment records delivery without silently restoring stale agreement acceptance", () => {
  const f = fixture();
  f.publish();
  f.reserve();
  f.agree();
  f.execute({
    type: "DECLARE_DELIVERY",
    pledgeId: "offer-a",
    evidence: "Delivery made under the then-current accepted agreement.",
  });
  f.time = "2026-10-11T10:00:00Z";
  f.execute({ type: "RECONCILE_EXPIRY" }, "system-expiry");
  f.execute({ type: "CONFIRM_DELIVERY", pledgeId: "offer-a" }, "recipient");
  assert.equal(f.state.pledges[0].status, "DELIVERED");
  assert.equal(fundingSummary(f.state, f.time).delivered, 10000);
  assert.equal(f.state.agreement!.status, "NEEDS_RECONFIRMATION");
});

test("general agreement acceptance binds each party to a precise revision", () => {
  let agreement = proposeAgreement({
    id: "architecture-agreement",
    revision: 1,
    terms: "Use a reversible pilot and review results together.",
    references: [{ id: "technical-option", revision: 1 }],
    requiredPartyIds: ["engineer", "operator"],
  });
  agreement = acceptAgreement(agreement, "engineer", 1, "2026-10-09T10:00:00Z");
  assert.equal(agreement.status, "AWAITING_ACCEPTANCE");
  assert.throws(
    () => acceptAgreement(agreement, "operator", 2, "2026-10-09T10:00:00Z"),
    /REVISION_CONFLICT/,
  );
  agreement = acceptAgreement(agreement, "operator", 1, "2026-10-09T10:00:00Z");
  assert.equal(agreement.status, "ACTIVE");
});
