// SPDX-License-Identifier: AGPL-3.0-only
import { contributionStatus, currentSynthesis } from "/core/index.js";

const app = document.querySelector("#app"),
  tools = document.querySelector("#tools"),
  errorBox = document.querySelector("#error");
const params = new URLSearchParams(location.search);
let agreementId = params.get("agreement"),
  token = "",
  record = null,
  tab = "overview",
  dirty = false,
  aiDraft = null,
  aiBusy = false;
let pendingRecord = null,
  editPledgeId = null,
  invites = [],
  aiStatus = { configured: false, model: "gpt-4.1-mini" };
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );
const uuid = () => crypto.randomUUID();
const state = () => record.coordination;
const party = (id) => record.config.parties.find((p) => p.id === id);
const name = (id) => party(id)?.name || (id === "system-expiry" ? "Automatic expiry check" : id);
const money = (minor) =>
  new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: record?.config.currency || "EUR",
  }).format(minor / 100);
const when = (at) =>
  at
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(at),
      )
    : "No deadline on intention";
const statuses = {
  INTENTION: "Intention",
  CONDITIONAL_OFFER: "Conditional offer",
  ACCEPTED_COMMITMENT: "Accepted commitment",
  RESERVED_FUNDS: "Verified reservation",
  DELIVERED: "Recipient-confirmed delivery",
  EXPIRED: "Expired",
  WITHDRAWN: "Withdrawn",
};
const errors = {
  VERSION_CONFLICT:
    "Another participant changed the record. Refresh it before submitting again; your unsaved input is still here.",
  ACCESS_REQUIRED:
    "This access link is missing or has been replaced. Ask the coordinator for a fresh invitation.",
  PARTY_FORBIDDEN: "Your participant role cannot perform this action.",
  DEPENDENCY_REVIEW_REQUIRED: "Review the changed dependencies before relying on this offer.",
  DEPENDENCIES_INVALID:
    "Dependencies must be current and cannot form a cycle. Remove expired or withdrawn dependencies when revising the offer.",
  PLEDGE_NOT_CURRENT:
    "This offer is no longer current. The donor must renew it with a future deadline.",
  CONDITIONS_UNVERIFIED:
    "The independent verifier must verify every condition before funds can be recorded as reserved.",
  ALLOCATION_NOT_READY:
    "Allocation is blocked until the current agreement is accepted and the full target has verified reservations.",
  OFFER_NOT_ACCEPTED:
    "The recipient must accept each included offer before it can enter an agreement.",
  AGREEMENT_STALE:
    "This agreement has changed. The coordinator must prepare current terms and collect fresh acceptances.",
  AGREEMENT_REVISION_CONFLICT: "These agreement terms have changed. Refresh before accepting.",
  EXPIRY_INVALID: "An offer needs a future availability deadline.",
  OFFER_INVALID: "Enter a valid amount and a description of at least 10 characters.",
  CONDITIONS_INVALID: "Every condition needs at least 10 characters.",
  EVIDENCE_INVALID: "Give an evidence reference or note of at least 10 characters.",
  AI_NOT_CONFIGURED: "Add an OpenAI API key in AI settings first.",
  AI_RATE_LIMITED: "OpenAI reported a quota or rate limit. The shared record is unchanged.",
  AI_KEY_INVALID: "OpenAI rejected the configured key.",
  AI_INVALID_ARTIFACT: "The AI draft failed source checks. Try again or write a manual draft.",
  AI_STALE: "The shared record changed while AI was drafting. Refresh and request a new draft.",
  CONTRIBUTIONS_INCOMPLETE:
    "Every donor and the recipient needs to record their perspectives first.",
  OPTIONS_NOT_READY: "Every required participant must confirm this synthesis before selection.",
  AGREEMENT_INVALID:
    "Select at least one accepted commitment and write agreement terms of at least 10 characters.",
  PARTIES_INVALID:
    "Use distinct names for the coordinator, recipient, verifier, and at least two donors.",
  COORDINATION_INVALID: "Enter a title, a specific outcome, and a positive funding target.",
  CONFIRMATION_INVALID:
    "A requested revision or dissent needs an explanation of at least 10 characters.",
};
function showError(error) {
  errorBox.textContent = errors[error.code] || error.message || "The request failed.";
  errorBox.hidden = false;
  errorBox.scrollIntoView({ block: "nearest" });
}
function safe(handler) {
  return async (event) => {
    event?.preventDefault();
    try {
      await handler(event);
    } catch (error) {
      showError(error);
    }
  };
}
function bind(action, handler) {
  document
    .querySelectorAll(`[data-action="${action}"]`)
    .forEach((el) => el.addEventListener("click", safe(handler)));
}
async function request(path, body, authorized = true) {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(authorized && token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(100_000),
  });
  const result = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(result.code || "Request failed"), { code: result.code });
  }
  return result;
}
async function refresh() {
  record = await request(`/api/agreements/${agreementId}`);
  pendingRecord = null;
  aiDraft = null;
  dirty = false;
  document.querySelector("#updates").hidden = true;
  render();
}
async function command(payload, channel = "COORDINATION") {
  errorBox.hidden = true;
  record = await request(`/api/agreements/${agreementId}/commands`, {
    expectedRevision: record.revision,
    channel,
    command: { ...payload, id: uuid() },
  });
  dirty = false;
  pendingRecord = null;
  render();
}
function readMinor(value) {
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new Error("Enter an amount with at most two decimal places.");
  }
  const [whole, fraction = ""] = text.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount)) {
    throw new Error("Amount is too large.");
  }
  return amount;
}
function offerData(form) {
  const expires = String(form.get("expires") || "");
  return {
    amountMinor: readMinor(form.get("amount")),
    description: String(form.get("description")).trim(),
    expiresAt: expires ? new Date(expires).toISOString() : null,
    conditions: String(form.get("conditions") || "")
      .split("\n")
      .map((text) => text.trim())
      .filter(Boolean)
      .map((text) => ({ id: uuid(), text })),
    dependsOnPledgeIds: form.getAll("dependency").map(String),
  };
}
function header() {
  tools.innerHTML = `<button class="secondary" data-action="settings">AI settings</button>${record ? '<button class="secondary" data-action="refresh">Refresh record</button><button class="secondary" data-action="export">Export record</button>' : '<a class="muted-link" href="/">Local deliberation</a>'}`;
  bind("refresh", refresh);
  bind("export", () => {
    const payload = {
      protocolVersion: 1,
      config: record.config,
      sessionConfig: record.sessionConfig,
      coordinationEvents: record.coordinationEvents,
      deliberationEvents: record.deliberationEvents,
      exportedAt: new Date().toISOString(),
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "multi-party-agreement.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  bind("settings", () => {
    document.querySelector("#ai-key").value = "";
    document.querySelector("#ai-model").value = aiStatus.model;
    document.querySelector("#settings-error").hidden = true;
    document.querySelector("#ai-settings").showModal();
  });
}
function setup() {
  header();
  app.innerHTML = `<div class="intro"><p class="eyebrow">Many parties, one outcome</p><h1>Coordinate commitments, together.</h1><p>A shared, current account of offers, conditions, deadlines, and agreement. Start with one outcome and an all-or-nothing funding target.</p></div>
  <div class="setup"><form id="create-form"><h2>Start a shared agreement</h2><label for="title">Outcome title</label><input id="title" name="title" required maxlength="180" value="Many donors, one outcome">
  <label for="outcome">What will the funding achieve?</label><textarea id="outcome" name="outcome" required minlength="10" maxlength="3000">Coordinate support for one outcome without confusing announced support with current, verified commitments.</textarea>
  <div class="two"><div><label for="target">All-or-nothing target</label><input id="target" name="target" inputmode="decimal" required value="10000.00"></div><div><label for="currency">Currency</label><select id="currency" name="currency"><option>EUR</option><option>USD</option><option>GBP</option></select></div></div>
  <label for="coordinator">Coordinator</label><input id="coordinator" name="coordinator" required value="Coordinator"><label for="recipient">Recipient / outcome owner</label><input id="recipient" name="recipient" required value="Recipient"><label for="verifier">Independent verifier</label><input id="verifier" name="verifier" required value="Verifier">
  <label for="donors">Donors, one per line</label><textarea id="donors" name="donors" required>Donor A\nDonor B</textarea><div class="actions"><button>Create shared workspace</button></div></form>
  <aside class="aside"><h3>Keep each promise distinct</h3><ol><li>Intention</li><li>Conditional offer</li><li>Accepted commitment</li><li>Verified reservation</li><li>Recipient-confirmed delivery</li></ol><p>Offers have deadlines and verification conditions. A donor can link a waiting position to another offer; changes then surface for everyone affected.</p><p>Every party accepts the same agreement revision. A material change clears those acceptances and blocks allocation.</p><p class="note">These are experimental test rules based on the proposed design distinctions, not a protocol agreed in the meeting.</p></aside></div>`;
  document.querySelector("#create-form").addEventListener(
    "submit",
    safe(async (event) => {
      const form = new FormData(event.target),
        result = await request(
          "/api/agreements",
          {
            title: String(form.get("title")).trim(),
            outcome: String(form.get("outcome")).trim(),
            currency: form.get("currency"),
            targetMinor: readMinor(form.get("target")),
            coordinatorName: form.get("coordinator"),
            recipientName: form.get("recipient"),
            verifierName: form.get("verifier"),
            donorNames: String(form.get("donors"))
              .split("\n")
              .map((text) => text.trim())
              .filter(Boolean),
          },
          false,
        );
      agreementId = result.id;
      token = result.accessToken;
      sessionStorage.setItem(`agreement-access:${agreementId}`, token);
      record = result.record;
      invites = result.invites;
      history.replaceState(null, "", `/coordination.html?agreement=${agreementId}`);
      dirty = false;
      render();
    }),
  );
}
function metrics(current = record) {
  const values = current.summary;
  document.querySelector("#coverage-summary").textContent =
    `Target ${money(current.config.targetMinor)} · ${money(current.summary.remaining)} still needs verified coverage`;
  document.querySelector("#last-sync").textContent =
    `Last synchronized ${when(current.asOf)}. Offers remain separate until allocation is ready.`;
  const allocation = document.querySelector("#allocation-status");
  if (allocation) {
    allocation.className = current.allocation.ready ? "ready" : "blocked";
    allocation.querySelector("h2").textContent = current.allocation.ready
      ? "Allocation ready"
      : "Allocation blocked";
    allocation.querySelector("p").textContent = current.allocation.ready
      ? "The current agreement has every required acceptance and the full target has verified coverage."
      : "The full target needs current verified reservations, plus explicit acceptance of this agreement revision by every included donor and the recipient.";
  }
  document.querySelector("#metrics").innerHTML = [
    ["Intentions", values.intentions],
    ["Conditional offers", values.conditionalOffers],
    ["Accepted, unreserved", values.accepted],
    ["Verified reservations", values.reserved],
    ["Delivered", values.delivered],
  ]
    .map(
      ([label, value]) =>
        `<div class="metric"><strong>${escape(money(value))}</strong><span>${label}</span></div>`,
    )
    .join("");
}
function render() {
  if (!record) {
    setup();
    return;
  }
  header();
  app.innerHTML = `<div class="intro"><p class="eyebrow">Shared agreement · all-or-nothing</p><h1>${escape(record.config.title)}</h1><p>${escape(record.config.outcome)}</p><div class="identity">Signed in by participant link as <strong>${escape(record.actor.name)}</strong> · ${escape(record.actor.role.toLowerCase())}</div><div id="coverage-summary" class="summary-line">Target ${escape(money(record.config.targetMinor))} · ${escape(money(record.summary.remaining))} still needs verified coverage</div><p id="last-sync" class="note">Last synchronized ${escape(when(record.asOf))}. Offers remain separate until allocation is ready.</p></div>
    <div id="metrics" class="metrics" aria-label="Funding by stage"></div><nav class="tab-nav" aria-label="Agreement workspace">${[
      ["overview", "Agreement"],
      ["offers", "Offers & conditions"],
      ["deliberation", "Deliberation"],
      ["changes", "Changes"],
      ["history", "History"],
    ]
      .map(
        ([id, label]) =>
          `<button data-tab="${id}" ${tab === id ? 'aria-current="page"' : ""}>${label}</button>`,
      )
      .join("")}</nav><section id="workspace"></section>`;
  metrics();
  document.querySelectorAll("[data-tab]").forEach((button) =>
    button.addEventListener("click", () => {
      if (dirty && !window.confirm("Discard unsaved form changes?")) {
        return;
      }
      dirty = false;
      editPledgeId = null;
      tab = button.dataset.tab;
      render();
    }),
  );
  if (tab === "offers") {
    renderOffers();
  } else if (tab === "changes") {
    renderChanges();
  } else if (tab === "history") {
    renderHistory();
  } else if (tab === "deliberation") {
    renderDeliberation();
  } else {
    renderAgreement();
  }
  app.querySelectorAll("form").forEach((form) =>
    form.addEventListener("input", () => {
      dirty = true;
    }),
  );
}
function eligiblePledges() {
  return state().pledges.filter(
    (p) =>
      ["ACCEPTED_COMMITMENT", "RESERVED_FUNDS", "DELIVERED"].includes(p.status) && !p.needsReview,
  );
}
function renderAgreement() {
  const agreement = state().agreement;
  document.querySelector("#workspace").innerHTML =
    `<div id="allocation-status" class="${record.allocation.ready ? "ready" : "blocked"}"><h2>${record.allocation.ready ? "Allocation ready" : "Allocation blocked"}</h2><p>${record.allocation.ready ? "The current agreement has every required acceptance and the full target has verified coverage." : "The full target needs current verified reservations, plus explicit acceptance of this agreement revision by every included donor and the recipient."}</p></div>
    ${
      agreement
        ? `<div class="panel"><h2>Agreement revision ${agreement.revision}</h2><span class="tag">${escape(agreement.status === "ACTIVE" ? "Accepted by every required party" : agreement.status === "NEEDS_RECONFIRMATION" ? "Changed · rebuild and reconfirm" : "Awaiting party acceptance")}</span><p class="contract-terms">${escape(agreement.terms)}</p><h3>Included commitments</h3>${agreement.references
            .map((ref) => {
              const current = state().pledges.find((p) => p.id === ref.id),
                p = state().agreementPledgeSnapshots.find((p) => p.id === ref.id);
              return `<div class="record"><p class="summary-line">${escape(name(p.donorId))} · ${escape(money(p.amountMinor))} · agreed offer revision ${ref.revision}</p><p class="note">Available until ${escape(when(p.expiresAt))}. Current offer: ${escape(statuses[current.status])}${current.revision !== ref.revision ? ` · terms changed to revision ${current.revision}` : ""}</p>${p.conditions.map((c) => `<p class="references">Condition: ${escape(c.text)}</p>`).join("")}</div>`;
            })
            .join("")}
    <div class="party-list">${agreement.requiredPartyIds.map((id) => `<span>${escape(name(id))} · ${agreement.acceptances.some((row) => row.partyId === id && row.revision === agreement.revision) ? "accepted" : "not accepted"}</span>`).join("")}</div>
    ${agreement.requiredPartyIds.includes(record.actor.id) && agreement.status !== "NEEDS_RECONFIRMATION" && !agreement.acceptances.some((row) => row.partyId === record.actor.id) ? `<div class="actions"><button data-action="accept-agreement">Accept agreement revision ${agreement.revision}</button></div><p class="note">This accepts the displayed terms and listed offer revisions. Confirming an AI summary is a separate action.</p>` : ""}</div>`
        : '<div class="empty">No agreement has been proposed. Start with donor offers and recipient acceptance.</div>'
    }
    ${
      record.actor.role === "COORDINATOR"
        ? `<div class="panel"><h2>${agreement ? "Propose current agreement terms" : "Prepare a multi-party agreement"}</h2><form id="agreement-form"><label for="terms">Shared terms</label><textarea id="terms" name="terms" minlength="10" maxlength="8000" required>${escape(agreement?.terms || "Allocation proceeds only after the full target is covered by verified reservations and every included donor and the recipient has accepted these terms. Availability deadlines and verified offer conditions remain part of the agreement. Changes require a new review and fresh acceptance.")}</textarea><h3>Include recipient-accepted commitments</h3>${
            eligiblePledges()
              .map(
                (p) =>
                  `<label class="inline-check"><input type="checkbox" name="pledge" value="${escape(p.id)}" checked>${escape(name(p.donorId))} · ${escape(money(p.amountMinor))} · revision ${p.revision}</label>`,
              )
              .join("") || '<p class="note">There are no current accepted commitments yet.</p>'
          }<div class="actions"><button ${eligiblePledges().length ? "" : "disabled"}>Propose agreement for acceptance</button></div></form></div>${inviteHtml()}`
        : ""
    }`;
  bind("accept-agreement", () =>
    command({ type: "ACCEPT_AGREEMENT", agreementRevision: agreement.revision }),
  );
  if (record.actor.role === "COORDINATOR") {
    document.querySelector("#agreement-form").addEventListener(
      "submit",
      safe((event) => {
        const form = new FormData(event.target);
        return command({
          type: "PROPOSE_AGREEMENT",
          agreementId: agreement?.id || uuid(),
          pledgeIds: form.getAll("pledge"),
          terms: String(form.get("terms")).trim(),
        });
      }),
    );
    bind("invite", async (event) => {
      const invitation = await request(`/api/agreements/${agreementId}/invites`, {
        participantId: event.currentTarget.dataset.partyId,
      });
      invites = invites.filter((p) => p.id !== invitation.id);
      invites.push(invitation);
      render();
    });
  }
}
function inviteHtml() {
  return `<details class="panel" ${invites.length ? "open" : ""}><summary>Participant access links</summary><p class="invites-note">Send each person only their own link. Each link grants that participant’s role; there is no role switcher. Links work on browsers that can reach this local server. Replacing a link revokes the previous one.</p>${record.config.parties
    .filter((p) => p.id !== record.actor.id)
    .map((p) => {
      const invitation = invites.find((i) => i.id === p.id);
      return `<div class="invite-row"><strong>${escape(p.name)}</strong> <small>${escape(p.role.toLowerCase())}</small>${invitation ? `<label for="invite-${escape(p.id)}">${escape(p.name)} access link</label><input class="invite-secret" id="invite-${escape(p.id)}" readonly value="${escape(`${location.origin}/coordination.html?agreement=${agreementId}#access=${invitation.token}`)}">` : ""}<div class="actions"><button class="secondary" data-action="invite" data-party-id="${escape(p.id)}">${invitation ? "Replace link" : "Issue access link"}</button></div></div>`;
    })
    .join("")}</details>`;
}
function pledgeHtml(p) {
  const own = p.donorId === record.actor.id,
    live = !["EXPIRED", "WITHDRAWN", "DELIVERED"].includes(p.status);
  return `<article class="panel ${p.needsReview ? "review-needed" : ""}"><div class="pledge-head"><div><h3>${escape(name(p.donorId))}</h3><span class="tag">${escape(statuses[p.status])}</span></div><strong>${escape(money(p.amountMinor))}</strong></div><p>${escape(p.description)}</p><p class="note">Offer revision ${p.revision} · ${escape(when(p.expiresAt))}</p>
    ${p.needsReview ? '<p class="bad">A linked offer changed. This position needs donor review and does not count toward coverage.</p>' : ""}
    ${
      p.dependencies.length
        ? `<p class="references">Depends on: ${p.dependencies
            .map((ref) => {
              const source = state().pledges.find((row) => row.id === ref.id);
              return `${escape(name(source.donorId))} · revision ${ref.revision} · now ${escape(statuses[source.status])}`;
            })
            .join("; ")}</p>`
        : ""
    }
    ${p.conditions.length ? `<div class="flat"><h3>Verification conditions</h3>${p.conditions.map((condition) => `<div class="record"><p class="quote">${escape(condition.text)}</p>${condition.verification ? `<p class="references">Verified by ${escape(name(condition.verification.actorId))}: ${escape(condition.verification.evidence)}</p>` : '<p class="note">Not independently verified</p>'}${record.actor.role === "VERIFIER" && live && !p.needsReview && !condition.verification ? `<button class="secondary" data-action="verify-condition" data-pledge-id="${escape(p.id)}" data-condition-id="${escape(condition.id)}">Verify condition</button>` : ""}</div>`).join("")}</div>` : '<p class="note">No additional offer conditions recorded. Reservation still needs independent verification.</p>'}
    ${p.reservation ? `<div class="flat"><h3>Reservation evidence</h3><p class="references">${escape(p.reservation.evidence)}</p><p class="note">${p.reservation.verifiedBy ? `Verified by ${escape(name(p.reservation.verifiedBy))}` : "Declared by donor; not verified"}</p></div>` : ""}
    ${p.delivery ? `<div class="flat"><h3>Delivery evidence</h3><p class="references">${escape(p.delivery.evidence)}</p><p class="note">${p.delivery.receivedBy ? `Receipt confirmed by ${escape(name(p.delivery.receivedBy))}` : "Declared by donor; awaiting recipient confirmation"}</p></div>` : ""}
    <div class="actions">${own && p.status !== "DELIVERED" ? `<button class="secondary" data-action="edit-offer" data-pledge-id="${escape(p.id)}">${p.status === "INTENTION" ? "Turn intention into offer" : "Revise offer"}</button>${live ? `<button class="secondary" data-action="withdraw" data-pledge-id="${escape(p.id)}">Withdraw offer</button>` : ""}` : ""}
    ${own && p.needsReview && live ? `<button class="secondary" data-action="review-dependencies" data-pledge-id="${escape(p.id)}">Review linked offers</button>` : ""}
    ${record.actor.role === "RECIPIENT" && p.status === "CONDITIONAL_OFFER" && !p.needsReview ? `<button data-action="accept-offer" data-pledge-id="${escape(p.id)}">Accept conditional offer</button>` : ""}
    ${own && p.status === "ACCEPTED_COMMITMENT" && !p.needsReview && p.conditions.every((c) => c.verification) ? `<button data-action="declare-reservation" data-pledge-id="${escape(p.id)}">Declare reservation evidence</button>` : ""}
    ${record.actor.role === "VERIFIER" && p.status === "ACCEPTED_COMMITMENT" && p.reservation && !p.needsReview ? `<button data-action="verify-reservation" data-pledge-id="${escape(p.id)}">Verify reservation</button>` : ""}
    ${own && p.status === "RESERVED_FUNDS" && record.allocation.ready && !p.delivery ? `<button data-action="declare-delivery" data-pledge-id="${escape(p.id)}">Declare delivery evidence</button>` : ""}
    ${record.actor.role === "RECIPIENT" && ["RESERVED_FUNDS", "EXPIRED", "WITHDRAWN"].includes(p.status) && p.delivery ? `<button data-action="confirm-delivery" data-pledge-id="${escape(p.id)}">Confirm received delivery</button>` : ""}</div></article>`;
}
function renderOffers() {
  const editing = state().pledges.find((p) => p.id === editPledgeId);
  const dependencies = state().pledges.filter(
    (p) => p.id !== editPledgeId && !["EXPIRED", "WITHDRAWN"].includes(p.status),
  );
  document.querySelector("#workspace").innerHTML = `${
    record.actor.role === "DONOR"
      ? `<div class="panel"><h2>${editing ? "Review your offer terms" : "Record your donor position"}</h2><form id="offer-form"><div class="two"><div><label for="amount">Amount (${escape(record.config.currency)})</label><input id="amount" name="amount" inputmode="decimal" value="${editing ? (editing.amountMinor / 100).toFixed(2) : "0.00"}" required></div><div><label for="expires">Available until (your local time)</label><input id="expires" name="expires" type="datetime-local" ${editing?.expiresAt ? `value="${localInput(editing.expiresAt)}"` : ""}></div></div>
    <label for="description">Intention, conditions, or reason for holding back</label><textarea id="description" name="description" required minlength="10" maxlength="2000">${escape(editing?.description || "")}</textarea><label for="conditions">Conditions to verify, one per line</label><textarea id="conditions" name="conditions" maxlength="32000">${escape(editing?.conditions.map((c) => c.text).join("\n") || "")}</textarea>
    ${dependencies.length ? `<h3>Offers this position depends on</h3><p class="note">Link another offer if its availability affects whether you will commit. A change will then flag your position for review.</p>${dependencies.map((p) => `<label class="inline-check"><input type="checkbox" name="dependency" value="${escape(p.id)}" ${editing?.dependencies.some((ref) => ref.id === p.id) ? "checked" : ""}>${escape(name(p.donorId))} · ${escape(money(p.amountMinor))} · ${escape(statuses[p.status])}</label>`).join("")}` : ""}
    ${!editing ? '<label class="inline-check"><input type="checkbox" name="publish">Publish as a conditional offer now (positive amount and future deadline required)</label>' : '<p class="note">Publishing revised terms resets recipient acceptance, verification and any affected agreement acceptance. Earlier records remain in history.</p>'}<div class="actions"><button>${editing ? "Publish current offer terms" : "Record donor position"}</button>${editing ? '<button type="button" class="secondary" data-action="cancel-edit">Cancel edit</button>' : ""}</div></form></div>`
      : ""
  }
    ${state().pledges.length ? state().pledges.map(pledgeHtml).join("") : '<div class="empty">No donor positions recorded. Donors use their own access links to announce intentions or publish offers.</div>'}`;
  if (record.actor.role === "DONOR") {
    document.querySelector("#offer-form").addEventListener(
      "submit",
      safe(async (event) => {
        const form = new FormData(event.target),
          offer = offerData(form);
        if (editing || form.has("publish")) {
          if (
            offer.amountMinor <= 0 ||
            !offer.expiresAt ||
            Date.parse(offer.expiresAt) <= Date.now()
          ) {
            throw new Error("A conditional offer needs a positive amount and a future deadline.");
          }
        }
        const pledgeId = editing?.id || uuid();
        if (editing) {
          await command({
            type: editing.status === "INTENTION" ? "PUBLISH_OFFER" : "REVISE_OFFER",
            pledgeId,
            offer,
          });
        } else {
          await command({
            type: form.has("publish") ? "ANNOUNCE_AND_OFFER" : "ANNOUNCE_INTENTION",
            pledgeId,
            offer,
          });
        }
        editPledgeId = null;
        render();
      }),
    );
  }
  bind("edit-offer", (event) => {
    editPledgeId = event.currentTarget.dataset.pledgeId;
    dirty = false;
    render();
    document.querySelector("#offer-form").scrollIntoView();
  });
  bind("cancel-edit", () => {
    editPledgeId = null;
    dirty = false;
    render();
  });
  for (const [action, type] of [
    ["accept-offer", "ACCEPT_OFFER"],
    ["withdraw", "WITHDRAW_OFFER"],
    ["review-dependencies", "REVIEW_DEPENDENCIES"],
    ["verify-reservation", "VERIFY_RESERVATION"],
    ["confirm-delivery", "CONFIRM_DELIVERY"],
  ]) {
    bind(action, (event) => command({ type, pledgeId: event.currentTarget.dataset.pledgeId }));
  }
  for (const [action, type] of [
    ["declare-reservation", "DECLARE_RESERVATION"],
    ["declare-delivery", "DECLARE_DELIVERY"],
    ["verify-condition", "VERIFY_CONDITION"],
  ]) {
    bind(action, (event) => {
      const evidence = window.prompt(
        "Record an evidence reference or verification note (at least 10 characters). This records an attestation; it does not move funds.",
      );
      if (evidence === null) {
        return;
      }
      return command({
        type,
        pledgeId: event.currentTarget.dataset.pledgeId,
        ...(type === "VERIFY_CONDITION"
          ? { conditionId: event.currentTarget.dataset.conditionId }
          : {}),
        evidence,
      });
    });
  }
}
function localInput(at) {
  const date = new Date(at);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
function renderChanges() {
  document.querySelector("#workspace").innerHTML =
    `<h2>When one position affects another</h2><p>Expiry, withdrawal and revised terms flag linked positions and invalidate affected agreement acceptances. Acknowledging a notice does not restore an offer or approve revised terms.</p>${
      state().impacts.length
        ? [...state().impacts]
            .reverse()
            .map(
              (impact) =>
                `<article class="change"><h3>${escape(name(state().pledges.find((p) => p.id === impact.pledgeId).donorId))} · ${escape(when(impact.at))}</h3><p>${escape(impact.reason)}</p><p class="references">Affected parties: ${impact.affectedPartyIds.map((id) => escape(name(id))).join(", ")}</p>${impact.dependentPledgeIds.length ? `<p class="references">Positions needing review: ${impact.dependentPledgeIds.map((id) => escape(name(state().pledges.find((p) => p.id === id).donorId))).join(", ")}</p>` : ""}${impact.affectedPartyIds.includes(record.actor.id) && !impact.acknowledgedBy.includes(record.actor.id) ? `<button class="secondary" data-action="acknowledge" data-impact-id="${escape(impact.id)}">Acknowledge change</button>` : ""}</article>`,
            )
            .join("")
        : '<div class="empty">No offer changes yet.</div>'
    }`;
  bind("acknowledge", (event) =>
    command({ type: "ACKNOWLEDGE_CHANGE", impactId: event.currentTarget.dataset.impactId }),
  );
}
function renderHistory() {
  const events = [
    ...record.coordinationEvents.map((event) => ({ ...event, channel: "Commitment" })),
    ...record.deliberationEvents.map((event) => ({ ...event, channel: "Deliberation" })),
  ].sort((a, b) => b.command.at.localeCompare(a.command.at));
  document.querySelector("#workspace").innerHTML =
    `<h2>Accountable history</h2><p>Each change records its actor and time. Past terms and acceptances remain in the exported event record.</p>${events.map((event) => `<div class="history-row"><strong>${escape(event.command.type.replaceAll("_", " ").toLowerCase())}</strong><small>${escape(name(event.command.actorId))} · ${escape(when(event.command.at))} · ${event.channel}</small></div>`).join("") || '<div class="empty">No actions recorded yet.</div>'}`;
}
function renderDeliberation() {
  const session = record.deliberation,
    synthesis = currentSynthesis(session),
    actor = session.config.participants.find((p) => p.id === record.actor.id),
    ready = contributionStatus(session).complete;
  const sourceName = (id) => {
    const c = session.contributions.find((c) => c.id === id);
    return `${name(c.participantId)} · ${session.config.categories.find((category) => category.id === c.categoryId).label}`;
  };
  const workspace = document.querySelector("#workspace");
  if (aiDraft) {
    workspace.innerHTML = `<h2>Review the proposed approach</h2><p>${aiDraft.provenance.method === "MODEL" ? `AI draft from ${escape(aiDraft.provenance.model)}. It proposes options; it cannot create donor commitments or accept an agreement.` : "Prepare an option from the shared record. Concerns stay unresolved until a traced condition responds to them."}</p><form id="synthesis-form"><div class="panel"><h3>Participant perspectives</h3>${aiDraft.summary.map((item, index) => `<label for="summary-${index}">${item.sourceIds.map((id) => escape(sourceName(id))).join(", ")}</label><textarea id="summary-${index}" data-summary="${index}" required maxlength="3000">${escape(item.text)}</textarea>`).join("")}</div>
    ${aiDraft.tensions.length ? `<div class="panel"><h3>Unresolved tensions</h3>${aiDraft.tensions.map((item, index) => `<label for="tension-${index}">${item.sourceIds.map((id) => escape(sourceName(id))).join(", ")}</label><textarea id="tension-${index}" data-tension="${index}" required maxlength="3000">${escape(item.text)}</textarea>`).join("")}</div>` : ""}
    ${aiDraft.options.map((option, index) => `<div class="panel"><h3>Option ${index + 1}</h3><label for="option-title-${index}">Name</label><input id="option-title-${index}" data-option-title="${index}" required maxlength="180" value="${escape(option.title)}"><label for="option-description-${index}">Approach</label><textarea id="option-description-${index}" data-option-description="${index}" required maxlength="3000">${escape(option.description)}</textarea>${option.conditions.map((condition, ci) => `<label for="condition-${index}-${ci}">Condition ${ci + 1}</label><textarea id="condition-${index}-${ci}" data-condition="${index}-${ci}" required maxlength="3000">${escape(condition.text)}</textarea><p class="note">Linked to ${condition.sourceIds.map((id) => escape(sourceName(id))).join(", ")}</p>`).join("")}<p class="note">Unresolved: ${option.unresolvedSourceIds.length ? option.unresolvedSourceIds.map((id) => escape(sourceName(id))).join(", ") : "none marked; participants must assess the adequacy of the proposed conditions"}</p></div>`).join("")}
    <div class="actions"><button>Share synthesis for confirmation</button><button type="button" class="secondary" data-action="discard-draft">Discard draft</button></div></form>`;
    const capture = () => {
      document.querySelectorAll("[data-summary]").forEach((el) => {
        aiDraft.summary[Number(el.dataset.summary)].text = el.value.trim();
      });
      document.querySelectorAll("[data-tension]").forEach((el) => {
        aiDraft.tensions[Number(el.dataset.tension)].text = el.value.trim();
      });
      document.querySelectorAll("[data-option-title]").forEach((el) => {
        aiDraft.options[Number(el.dataset.optionTitle)].title = el.value.trim();
      });
      document.querySelectorAll("[data-option-description]").forEach((el) => {
        aiDraft.options[Number(el.dataset.optionDescription)].description = el.value.trim();
      });
      document.querySelectorAll("[data-condition]").forEach((el) => {
        const [oi, ci] = el.dataset.condition.split("-").map(Number);
        aiDraft.options[oi].conditions[ci].text = el.value.trim();
      });
    };
    document.querySelector("#synthesis-form").addEventListener("input", capture);
    document.querySelector("#synthesis-form").addEventListener(
      "submit",
      safe(async () => {
        capture();
        const submitted = aiDraft;
        await command({ type: "SYNTHESIZE", synthesis: submitted }, "DELIBERATION");
        aiDraft = null;
        render();
      }),
    );
    bind("discard-draft", () => {
      aiDraft = null;
      dirty = false;
      render();
    });
    return;
  }
  const canGenerate =
    record.actor.role === "COORDINATOR" &&
    ready &&
    (session.stage === "COLLECTING" ||
      session.confirmations.some(
        (c) => c.synthesisId === session.synthesisId && c.decision === "MODIFY",
      ));
  workspace.innerHTML = `<h2>Deliberate before agreeing</h2><p>Discuss the outcome, concerns and conditions together. Confirming this synthesis means it represents your perspective; accepting a funding agreement is a separate, explicit action.</p>
    ${session.stage === "COLLECTING" && actor.permissions.includes("CONTRIBUTE") ? `<form id="perspective-form" class="panel"><h3>Your perspective</h3>${session.config.categories.map((category) => `<label for="perspective-${category.id}">${escape(category.label)}</label><textarea id="perspective-${category.id}" name="${category.id}" required minlength="10" maxlength="2000"></textarea>`).join("")}<div class="actions"><button>Record perspective</button></div></form>` : ""}
    ${canGenerate ? `<div class="actions"><button data-action="draft-ai" ${aiBusy ? "disabled" : ""}>${aiBusy ? "AI is drafting…" : synthesis ? "Revise with AI" : "Draft with AI"}</button><button class="secondary" data-action="draft-manual">Draft manually</button></div><p class="note">AI receives the shared perspectives, current offer states, conditions, deadlines and revision requests. It cannot verify funds or make commitments.</p>` : ""}
    ${synthesis ? `<div class="panel"><h3>Current synthesis</h3>${synthesis.summary.map((item) => `<div class="record"><p class="source">${item.sourceIds.map((id) => escape(sourceName(id))).join(", ")}</p><p class="quote">${escape(item.text)}</p></div>`).join("")}${synthesis.tensions.length ? `<h3>Tensions</h3>${synthesis.tensions.map((item) => `<p>${escape(item.text)}</p>`).join("")}` : ""}</div>${synthesis.options.map((option) => `<article class="panel"><h3>${escape(option.title)}</h3><p>${escape(option.description)}</p><ul>${option.conditions.map((c) => `<li>${escape(c.text)}</li>`).join("")}</ul>${option.unresolvedSourceIds.length ? `<p class="note">Unresolved: ${option.unresolvedSourceIds.map((id) => escape(sourceName(id))).join(", ")}</p>` : ""}${session.stage === "OPTIONS_READY" && actor.permissions.includes("SELECT") ? `<button data-action="select-option" data-option-id="${escape(option.id)}">Select this approach</button>` : ""}</article>`).join("")}` : ""}
    ${synthesis && ["AWAITING_CONFIRMATION", "OPTIONS_READY"].includes(session.stage) && actor.permissions.includes("CONFIRM") ? `<form id="confirmation-form" class="panel"><h3>Does the synthesis represent your perspective?</h3><label for="decision">Response</label><select id="decision" name="decision"><option value="CONFIRM">Confirm synthesis</option><option value="MODIFY">Request revision</option><option value="DISSENT">Record dissent</option><option value="ABSTAIN">Abstain</option></select><label for="detail">Explanation</label><textarea id="detail" name="detail" maxlength="2000"></textarea><div class="actions"><button>Record synthesis response</button></div></form>` : ""}
    <div class="party-list">${session.config.requiredConfirmerIds
      .map((id) => {
        const response = session.confirmations.find(
          (c) => c.participantId === id && c.synthesisId === session.synthesisId,
        );
        return `<span>${escape(name(id))} · ${escape(response?.decision.toLowerCase() || "not confirmed")}</span>`;
      })
      .join("")}</div>
    ${session.confirmations
      .filter((c) => c.synthesisId === session.synthesisId && c.detail)
      .map((c) => `<p><strong>${escape(name(c.participantId))}:</strong> ${escape(c.detail)}</p>`)
      .join("")}
    ${session.stage === "OPTION_SELECTED" ? '<div class="ready"><h3>Approach selected, agreement not yet formed</h3><p>Prepare current agreement terms in the Agreement tab and obtain explicit party acceptances.</p></div>' : ""}
    ${record.actor.role === "COORDINATOR" && session.stage !== "COLLECTING" ? '<div class="actions"><button class="secondary" data-action="reopen-deliberation">Reopen deliberation</button></div>' : ""}
    <details><summary>Original perspectives (${session.contributions.length})</summary>${session.contributions.map((c) => `<div class="record"><p class="source">${escape(sourceName(c.id))}</p><p class="quote">${escape(c.text)}</p></div>`).join("")}</details>`;
  const form = document.querySelector("#perspective-form");
  if (form) {
    form.addEventListener(
      "submit",
      safe(async (event) => {
        const values = new FormData(event.target);
        const contributions = session.config.categories.map((c) => ({
          id: uuid(),
          participantId: record.actor.id,
          categoryId: c.id,
          text: String(values.get(c.id)).trim(),
        }));
        if (contributions.some((c) => c.text.length < 10 || c.text.length > 2000)) {
          throw new Error("Each perspective needs 10–2,000 characters.");
        }
        await command({ type: "CONTRIBUTE_BATCH", contributions }, "DELIBERATION");
      }),
    );
  }
  bind("draft-ai", async () => {
    if (!aiStatus.configured) {
      document.querySelector('[data-action="settings"]').click();
      return;
    }
    if (aiBusy) {
      return;
    }
    aiBusy = true;
    render();
    const requestedRevision = record.revision;
    try {
      const result = await request(`/api/agreements/${agreementId}/ai`, {});
      const latest = await request(`/api/agreements/${agreementId}`);
      if (latest.revision !== requestedRevision || result.recordRevision !== requestedRevision) {
        record = latest;
        throw Object.assign(new Error("AI_STALE"), { code: "AI_STALE" });
      }
      aiDraft = result.synthesis;
      dirty = true;
      render();
    } finally {
      aiBusy = false;
      if (!aiDraft) {
        render();
      }
    }
  });
  bind("draft-manual", () => {
    const known = session.contributions.map((c) => c.id),
      concerns = session.contributions
        .filter(
          (c) =>
            session.config.categories.find((category) => category.id === c.categoryId)
              .requiresResolution,
        )
        .map((c) => c.id);
    aiDraft = {
      id: uuid(),
      summary: session.contributions.map((c) => ({ text: c.text, sourceIds: [c.id] })),
      tensions: [],
      options: [
        {
          id: "proposed-approach",
          title: "",
          description: "",
          conditions: [{ text: "", sourceIds: known }],
          addressedSourceIds: [],
          unresolvedSourceIds: concerns,
        },
      ],
      provenance: {
        method: "MANUAL",
        provider: record.actor.id,
        model: "none",
        templateVersion: "coordination-manual-1",
      },
    };
    dirty = true;
    render();
  });
  const confirmationForm = document.querySelector("#confirmation-form");
  if (confirmationForm) {
    confirmationForm.addEventListener(
      "submit",
      safe((event) => {
        const values = new FormData(event.target);
        return command(
          {
            type: "CONFIRM",
            synthesisId: synthesis.id,
            decision: values.get("decision"),
            detail: String(values.get("detail")).trim(),
          },
          "DELIBERATION",
        );
      }),
    );
  }
  bind("select-option", (event) =>
    command(
      { type: "SELECT", synthesisId: synthesis.id, optionId: event.currentTarget.dataset.optionId },
      "DELIBERATION",
    ),
  );
  bind("reopen-deliberation", () => {
    const reason = window.prompt("Why is deliberation being reopened?");
    if (reason !== null) {
      return command({ type: "REOPEN", reason }, "DELIBERATION");
    }
  });
}

if (agreementId) {
  const supplied = new URLSearchParams(location.hash.slice(1)).get("access");
  if (supplied) {
    sessionStorage.setItem(`agreement-access:${agreementId}`, supplied);
    history.replaceState(null, "", `${location.pathname}${location.search}`);
  }
  token = supplied || sessionStorage.getItem(`agreement-access:${agreementId}`) || "";
  refresh().catch((error) => {
    header();
    app.innerHTML =
      "<h1>Participant access needed</h1><p>Open the private link issued for your role. Each donor, recipient and verifier uses a separate link.</p>";
    showError(error);
  });
} else {
  setup();
}
fetch("/api/ai/status")
  .then((response) => response.json())
  .then((status) => {
    aiStatus = status;
  })
  .catch(() => {});
document
  .querySelector("#settings-close")
  .addEventListener("click", () => document.querySelector("#ai-settings").close());
document.querySelector("#ai-settings").addEventListener("close", () => {
  document.querySelector("#ai-key").value = "";
});
document.querySelector("#ai-settings-form").addEventListener(
  "submit",
  safe(async (event) => {
    const button = event.target.querySelector("button");
    button.disabled = true;
    try {
      aiStatus = await request(
        "/api/ai/configure",
        {
          apiKey: document.querySelector("#ai-key").value.trim(),
          model: document.querySelector("#ai-model").value.trim(),
        },
        false,
      );
      document.querySelector("#ai-key").value = "";
      document.querySelector("#ai-settings").close();
    } finally {
      button.disabled = false;
    }
  }),
);
setInterval(async () => {
  if (!agreementId || !record || document.hidden || aiBusy) {
    return;
  }
  try {
    const latest = await request(`/api/agreements/${agreementId}`);
    if (latest.revision === record.revision) {
      metrics(latest);
      return;
    }
    if (!dirty) {
      record = latest;
      pendingRecord = null;
      aiDraft = null;
      render();
    } else {
      pendingRecord = latest;
      metrics(latest);
      const updates = document.querySelector("#updates");
      updates.innerHTML =
        'The shared record changed. Funding totals are current; refresh before submitting your pending changes. <button class="secondary" id="load-updates">Refresh shared record</button>';
      updates.hidden = false;
      document.querySelector("#load-updates").addEventListener(
        "click",
        safe(async () => {
          record = pendingRecord;
          aiDraft = null;
          pendingRecord = null;
          dirty = false;
          updates.hidden = true;
          render();
        }),
      );
    }
  } catch (error) {
    if (error.code === "ACCESS_REQUIRED") {
      showError(error);
    }
  }
}, 3000);
