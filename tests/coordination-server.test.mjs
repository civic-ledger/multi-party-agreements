// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createAppServer } from "../web/server.mjs";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "coordination-test-"));
  let at = "2026-10-09T10:00:00Z";
  let server = createAppServer({ directory, now: () => at });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const request = async (path, token, body, suppliedOrigin = origin) => {
    const response = await fetch(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined
          ? {}
          : { origin: suppliedOrigin, "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
  };
  const created = await request("/api/agreements", null, {
    title: "Many donors, one outcome",
    outcome: "Keep all donor offers current before allocating support.",
    targetMinor: 10000,
    currency: "EUR",
    coordinatorName: "Coordinator",
    recipientName: "Recipient",
    verifierName: "Verifier",
    donorNames: ["Donor A", "Donor B"],
  });
  assert.equal(created.status, 201);
  const id = created.data.id,
    coordinator = { token: created.data.accessToken, ...created.data.record.actor },
    invites = created.data.invites;
  const donorA = invites.find((p) => p.name === "Donor A"),
    donorB = invites.find((p) => p.name === "Donor B"),
    recipient = invites.find((p) => p.role === "RECIPIENT"),
    verifier = invites.find((p) => p.role === "VERIFIER");
  const get = (party) => request(`/api/agreements/${id}`, party.token);
  const command = async (party, payload, revision, channel = "COORDINATION") => {
    if (revision === undefined) {
      revision = (await get(party)).data.revision;
    }
    return request(`/api/agreements/${id}/commands`, party.token, {
      expectedRevision: revision,
      channel,
      command: { id: randomUUID(), ...payload },
    });
  };
  const offer = (amountMinor = 10000, dependsOnPledgeIds = []) => ({
    amountMinor,
    description: "Support the stated outcome under an explicit deadline.",
    expiresAt: "2026-10-10T10:00:00Z",
    conditions: [],
    dependsOnPledgeIds,
  });
  const publish = async (party, pledgeId, amount = 10000, dependencies = []) => {
    assert.equal(
      (
        await command(party, {
          type: "ANNOUNCE_INTENTION",
          pledgeId,
          offer: offer(amount, dependencies),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await command(party, {
          type: "PUBLISH_OFFER",
          pledgeId,
          offer: offer(amount, dependencies),
        })
      ).status,
      200,
    );
  };
  return {
    directory,
    id,
    coordinator,
    donorA,
    donorB,
    recipient,
    verifier,
    get,
    command,
    offer,
    publish,
    request,
    set time(value) {
      at = value;
    },
    async restart() {
      await new Promise((resolve) => server.close(resolve));
      server = createAppServer({ directory, now: () => at });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      origin = `http://127.0.0.1:${server.address().port}`;
    },
  };
}

test("participant links grant only their own identity; shared reads never expose access credentials", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request(`/api/agreements/${f.id}`, null)).status, 401);
  const read = await f.get(f.donorA);
  assert.equal(read.data.actor.id, f.donorA.id);
  assert.equal(JSON.stringify(read.data).includes(f.donorB.token), false);
  assert.equal(read.data.access, undefined);
  await f.publish(f.donorA, "offer-a");
  const forged = await f.command(f.donorB, {
    type: "WITHDRAW_OFFER",
    pledgeId: "offer-a",
    actorId: f.donorA.id,
  });
  assert.notEqual(forged.status, 200);
  assert.equal((await f.get(f.donorA)).data.coordination.pledges[0].status, "CONDITIONAL_OFFER");
  const disk = JSON.parse(await readFile(join(f.directory, `${f.id}.json`), "utf8"));
  assert.equal(
    JSON.stringify(disk).includes(f.donorA.token),
    false,
    "Stored access credentials are hashes",
  );
  assert.equal(
    (
      await f.request(`/api/agreements/${f.id}/invites`, f.donorA.token, {
        participantId: f.donorB.id,
      })
    ).status,
    403,
  );
});

test("optimistic concurrency permits one writer and rejects stale party changes", async (t) => {
  const f = await fixture(t),
    revision = (await f.get(f.donorA)).data.revision;
  const results = await Promise.all([
    f.command(f.donorA, { type: "ANNOUNCE_INTENTION", pledgeId: "a", offer: f.offer() }, revision),
    f.command(f.donorB, { type: "ANNOUNCE_INTENTION", pledgeId: "b", offer: f.offer() }, revision),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await f.get(f.coordinator)).data.coordination.pledges.length, 1);
});

test("lost offer reaches the waiting donor as an audited change and survives restart", async (t) => {
  const f = await fixture(t);
  await f.publish(f.donorA, "covering-offer");
  const waiting = {
    ...f.offer(0, ["covering-offer"]),
    expiresAt: null,
    description: "I am holding back because the outcome seems already covered.",
  };
  assert.equal(
    (
      await f.command(f.donorB, {
        type: "ANNOUNCE_INTENTION",
        pledgeId: "waiting-position",
        offer: waiting,
      })
    ).status,
    200,
  );
  f.time = "2026-10-10T10:00:01Z";
  const read = await f.get(f.donorB);
  assert.equal(read.data.summary.conditionalOffers, 0);
  assert.equal(read.data.summary.verifiedCoverage, 0);
  assert.equal(
    read.data.coordination.pledges.find((p) => p.id === "waiting-position").needsReview,
    true,
  );
  assert.ok(read.data.coordination.impacts.at(-1).affectedPartyIds.includes(f.donorB.id));
  assert.equal(read.data.coordinationEvents.at(-1).command.actorId, "system-expiry");
  const version = read.data.revision;
  await f.restart();
  const restored = await f.get(f.recipient);
  assert.equal(restored.data.revision, version);
  assert.equal(restored.data.coordination.pledges[0].status, "EXPIRED");
});

test("recipient and donors explicitly accept an agreement before allocation; changed terms revoke acceptance", async (t) => {
  const f = await fixture(t);
  await f.publish(f.donorA, "offer-a", 6000);
  await f.publish(f.donorB, "offer-b", 4000);
  for (const [party, pledgeId] of [
    [f.donorA, "offer-a"],
    [f.donorB, "offer-b"],
  ]) {
    assert.equal((await f.command(f.recipient, { type: "ACCEPT_OFFER", pledgeId })).status, 200);
    assert.equal(
      (
        await f.command(party, {
          type: "DECLARE_RESERVATION",
          pledgeId,
          evidence: "An external reservation proof reference.",
        })
      ).status,
      200,
    );
    assert.equal(
      (await f.command(f.verifier, { type: "VERIFY_RESERVATION", pledgeId })).status,
      200,
    );
  }
  let result = await f.command(f.coordinator, {
    type: "PROPOSE_AGREEMENT",
    agreementId: "plan",
    pledgeIds: ["offer-a", "offer-b"],
    terms:
      "All-or-nothing allocation of the full verified target, under these current offer terms.",
  });
  assert.equal(result.status, 200);
  const agreementRevision = result.data.coordination.agreement.revision;
  for (const party of [f.recipient, f.donorA]) {
    assert.equal(
      (await f.command(party, { type: "ACCEPT_AGREEMENT", agreementRevision })).status,
      200,
    );
  }
  assert.equal((await f.get(f.coordinator)).data.allocation.ready, false);
  result = await f.command(f.donorB, { type: "ACCEPT_AGREEMENT", agreementRevision });
  assert.equal(result.data.allocation.ready, true);
  result = await f.command(f.donorA, {
    type: "REVISE_OFFER",
    pledgeId: "offer-a",
    offer: f.offer(5000),
  });
  assert.equal(result.data.coordination.agreement.status, "NEEDS_RECONFIRMATION");
  assert.equal(result.data.allocation.ready, false);
  assert.equal(result.data.coordination.agreement.acceptances.length, 0);
});

test("invitation replacement revokes the old credential and cross-origin writes are rejected", async (t) => {
  const f = await fixture(t);
  const replacement = await f.request(`/api/agreements/${f.id}/invites`, f.coordinator.token, {
    participantId: f.donorA.id,
  });
  assert.equal(replacement.status, 200);
  assert.equal((await f.get(f.donorA)).status, 401);
  assert.equal((await f.get({ ...f.donorA, token: replacement.data.token })).status, 200);
  const blocked = await f.request(
    `/api/agreements/${f.id}/commands`,
    f.donorB.token,
    {
      channel: "COORDINATION",
      expectedRevision: 0,
      command: { id: "bad", type: "ANNOUNCE_INTENTION", pledgeId: "bad", offer: f.offer() },
    },
    "https://unrelated.example",
  );
  assert.equal(blocked.status, 403);
});

test("shared deliberation identifies actual participants; user tokens cannot invoke expiry automation", async (t) => {
  const f = await fixture(t);
  const result = await f.command(
    f.donorA,
    {
      type: "CONTRIBUTE",
      contribution: {
        id: "perspective",
        participantId: f.donorA.id,
        categoryId: "concerns",
        text: "The availability of support must remain visible to everyone.",
      },
    },
    undefined,
    "DELIBERATION",
  );
  assert.equal(result.status, 200);
  assert.equal(
    (await f.get(f.donorB)).data.deliberation.contributions[0].participantId,
    f.donorA.id,
  );
  assert.equal((await f.command(f.coordinator, { type: "RECONCILE_EXPIRY" })).status, 403);
});

test("a multi-part perspective is persisted atomically or not at all", async (t) => {
  const f = await fixture(t);
  const contribution = (categoryId) => ({
    id: `source-${categoryId}`,
    participantId: f.donorA.id,
    categoryId,
    text: "A substantive perspective about the shared outcome.",
  });
  const invalid = await f.command(
    f.donorA,
    {
      type: "CONTRIBUTE_BATCH",
      contributions: [contribution("priorities"), contribution("unknown")],
    },
    undefined,
    "DELIBERATION",
  );
  assert.equal(invalid.status, 400);
  assert.equal((await f.get(f.donorA)).data.deliberationEvents.length, 0);
  const valid = await f.command(
    f.donorA,
    {
      type: "CONTRIBUTE_BATCH",
      contributions: [
        contribution("priorities"),
        contribution("concerns"),
        contribution("suggestions"),
      ],
    },
    undefined,
    "DELIBERATION",
  );
  assert.equal(valid.status, 200);
  assert.equal(valid.data.deliberationEvents.length, 3);
  assert.equal(valid.data.revision, 1);
});

test("publishing a new offer is one atomic shared write", async (t) => {
  const f = await fixture(t);
  const invalid = await f.command(f.donorA, {
    type: "ANNOUNCE_AND_OFFER",
    pledgeId: "offer",
    offer: { ...f.offer(), amountMinor: 0 },
  });
  assert.equal(invalid.status, 400);
  assert.equal((await f.get(f.donorA)).data.coordination.pledges.length, 0);
  const published = await f.command(f.donorA, {
    type: "ANNOUNCE_AND_OFFER",
    pledgeId: "offer",
    offer: f.offer(),
  });
  assert.equal(published.status, 200);
  assert.equal(published.data.revision, 1);
  assert.equal(published.data.coordinationEvents.length, 2);
  assert.equal(published.data.coordination.pledges[0].status, "CONDITIONAL_OFFER");
});
