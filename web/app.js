// SPDX-License-Identifier: AGPL-3.0-only
import {
  apply,
  createSession,
  currentSynthesis,
  decide,
  contributionStatus,
  project,
} from "/core/index.js";

const app = document.querySelector("#app");
const tools = document.querySelector("#tools");
const errorBox = document.querySelector("#error");
const key = "deliberation-workspace-v1";
let session = null;
let events = [];
let actorId = "";
let draft = null;
let aiStatus = { configured: false, model: "", provider: "OpenAI" };
let aiBusy = false;
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );
const id = () => crypto.randomUUID();
const labels = {
  COLLECTING: "Gather perspectives",
  AWAITING_CONFIRMATION: "Review together",
  OPTIONS_READY: "Choose a way forward",
  OPTION_SELECTED: "Option selected",
  CLOSED: "Closed without agreement",
  CANCELLED: "Cancelled",
};
const categoryName = (categoryId) =>
  session.config.categories.find((c) => c.id === categoryId)?.label || categoryId;
const participantName = (participantId) =>
  session.config.participants.find((p) => p.id === participantId)?.name || participantId;
const sourceLabel = (contribution) =>
  `${participantName(contribution.participantId)} · ${categoryName(contribution.categoryId)}: ${contribution.text}`;
function showError(error) {
  const messages = {
    AI_NOT_CONFIGURED: "Add your OpenAI API key in AI settings first.",
    AI_KEY_REQUIRED: "Enter your OpenAI API key to enable AI drafting.",
    AI_KEY_INVALID: "OpenAI rejected the key. Update it in AI settings and try again.",
    AI_MODEL_INVALID:
      "OpenAI could not use this model. Check the model name and account access in AI settings.",
    AI_RATE_LIMITED:
      "OpenAI reported a rate or quota limit. Check your API account and try again later.",
    AI_TIMEOUT:
      "The AI request timed out. Your original record is unchanged; try again or draft manually.",
    AI_UNAVAILABLE: "OpenAI could not be reached. Try again or draft manually.",
    AI_INVALID_ARTIFACT:
      "The AI draft failed source or concern checks. Try again or draft manually; no synthesis has been recorded.",
    AI_INVALID_RESPONSE: "OpenAI returned an unreadable draft. Try again or draft manually.",
    AI_INCOMPLETE:
      "The model ran out of output space. Try a shorter conversation or draft manually.",
    AI_REFUSED: "The model declined this request. You can still prepare the synthesis manually.",
    AI_INPUT_TOO_LARGE:
      "This record is too large for AI drafting. Use manual synthesis or a smaller conversation.",
    AI_BUSY: "An AI draft is already running on this local server. Wait for it to finish.",
    AI_STALE:
      "The conversation changed while AI was drafting. Request a fresh draft from the current record.",
    OPTION_CONDITION_UNTRACED:
      "Every concern marked addressed needs a condition linked to its source.",
    CONTRIBUTIONS_INCOMPLETE: "Every participant needs to record each required perspective first.",
    ACTOR_FORBIDDEN: "Choose the facilitator to carry out this step.",
    CONFIRMATION_INVALID:
      "Describe your requested revision or disagreement in at least 10 characters.",
    OPTIONS_INVALID:
      "Add a title, description, and at least one condition with a linked source to every option.",
    SYNTHESIS_INVALID: "Each summary and tension needs text and a linked original contribution.",
    OPTIONS_NOT_READY: "All participants need to confirm the current synthesis before selection.",
    REASON_INVALID: "Give a reason of at least 10 characters.",
    CONTRIBUTION_INVALID: "Each perspective needs between 10 and 2,000 characters.",
  };
  errorBox.textContent = messages[error.code] || error.message || String(error);
  errorBox.hidden = false;
  errorBox.scrollIntoView({ block: "nearest" });
}
function persist() {
  try {
    localStorage.setItem(key, JSON.stringify({ config: session.config, events }));
  } catch {
    showError(
      new Error(
        "Browser storage is full or unavailable. Export your record before closing this tab.",
      ),
    );
  }
}
function execute(payload) {
  errorBox.hidden = true;
  const command = {
    ...payload,
    id: id(),
    actorId,
    expectedVersion: session.version,
    at: new Date().toISOString(),
  };
  const accepted = decide(session, command);
  for (const event of accepted) {
    session = apply(session, event);
    events.push(event);
  }
  persist();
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
function renderTools() {
  tools.innerHTML = `<button class="secondary" data-action="ai-settings">AI settings${aiStatus.configured ? " · key loaded" : ""}</button>${session ? '<button class="secondary" data-action="export">Export record</button><button class="secondary" data-action="new">New conversation</button>' : ""}`;
  bind("ai-settings", () => {
    document.querySelector("#ai-model").value = aiStatus.model;
    document.querySelector("#ai-key").value = "";
    document.querySelector("#ai-settings-error").hidden = true;
    document.querySelector("#ai-settings").showModal();
  });
}
async function aiRequest(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(100_000),
  });
  const result = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(result.code || "AI_UNAVAILABLE"), {
      code: result.code || "AI_UNAVAILABLE",
    });
  }
  return result;
}
function updateAiButtons() {
  document.querySelectorAll('[data-action="ai-draft"]').forEach((button) => {
    button.disabled = aiBusy || button.dataset.ready !== "true";
    button.textContent = aiBusy ? "AI is drafting…" : button.dataset.label;
  });
  document.querySelectorAll("[data-ai-status]").forEach((el) => {
    el.textContent = aiStatus.configured
      ? `OpenAI · ${aiStatus.model}. Drafting sends this topic, all recorded perspectives, and revision requests to OpenAI. Review the result before sharing it.`
      : "Add your OpenAI API key in AI settings to draft options. Manual drafting works without a key.";
  });
}
async function draftWithAi() {
  if (aiBusy) {
    return;
  }
  if (!aiStatus.configured) {
    document.querySelector('[data-action="ai-settings"]').click();
    return;
  }
  const requestedSessionId = session.config.id,
    requestedVersion = session.version,
    requestedActorId = actorId,
    requestedDraft = draft;
  errorBox.hidden = true;
  aiBusy = true;
  updateAiButtons();
  try {
    const result = await aiRequest("/api/ai/draft", { config: session.config, events, actorId });
    if (
      !session ||
      session.config.id !== requestedSessionId ||
      session.version !== requestedVersion ||
      actorId !== requestedActorId ||
      draft !== requestedDraft ||
      result.sessionId !== requestedSessionId ||
      result.version !== requestedVersion
    ) {
      throw Object.assign(new Error("AI_STALE"), { code: "AI_STALE" });
    }
    draft = result.synthesis;
    render();
  } finally {
    aiBusy = false;
    updateAiButtons();
  }
}
function renderSetup() {
  renderTools();
  app.innerHTML = `<div class="intro"><p class="eyebrow">A shared way forward</p><h1>Make room for every perspective.</h1><p>Turn a group’s hopes, concerns, and ideas into options everyone can review.</p></div>
    <div class="setup"><form id="setup-form"><h2>Start a conversation</h2>
    <label for="title">What are you deciding?</label><input id="title" name="title" required maxlength="180" placeholder="How should we organize our next project?">
    <label for="description">Give the group some context</label><textarea id="description" name="description" required maxlength="3000" placeholder="Describe the choice, what is known, and what is still open."></textarea>
    <label for="names">Participants, one per line</label><textarea id="names" name="names" required placeholder="Alex\nSam"></textarea><small>The first participant facilitates the conversation. Everyone confirms the synthesis.</small>
    <label>Perspectives to collect</label><div id="categories">${["Possibilities", "Concerns", "Suggestions"].map((name, index) => `<div class="category-row"><input name="category" aria-label="Perspective ${index + 1}" required maxlength="80" value="${name}"><label><input name="resolution-${index}" type="checkbox" ${index === 1 ? "checked" : ""}>Needs an explicit response in each option</label></div>`).join("")}</div>
    <div class="actions"><button>Start deliberation</button></div></form>
    <aside class="aside"><h3>From perspectives to possibilities</h3><ol><li>Each person records their view.</li><li>The facilitator drafts shared options.</li><li>Everyone confirms or requests changes.</li><li>A participant selects an option.</li></ol><p>Disagreement stays in the record. The group can also close without agreement.</p><div class="flat"><h3>Many donors, one outcome</h3><p>Track live offers, conditions, expiry, and separate party acceptances in a shared workspace.</p><a class="muted-link" href="/coordination.html">Start a multi-party agreement</a></div><div class="flat"><h3>Try a worked example</h3><p>Explore the same process in two different settings.</p><div class="actions"><button class="secondary" data-example="architecture">Technical architecture</button><button class="secondary" data-example="community">Community planning</button></div></div></aside></div>`;
  document.querySelector("#setup-form").addEventListener(
    "submit",
    safe((event) => {
      const form = new FormData(event.target);
      const names = String(form.get("names"))
        .split("\n")
        .map((name) => name.trim())
        .filter(Boolean);
      if (
        names.length < 2 ||
        names.length > 32 ||
        new Set(names).size !== names.length ||
        names.some((name) => name.length > 100)
      ) {
        throw new Error("Enter 2–32 distinct participant names, each at most 100 characters.");
      }
      const participants = names.map((name, index) => ({
        id: `person-${index + 1}`,
        name,
        kind: "HUMAN",
        role: index === 0 ? "facilitator" : "participant",
        permissions:
          index === 0
            ? ["CONTRIBUTE", "CONFIRM", "SELECT", "SYNTHESIZE", "CLOSE", "REOPEN"]
            : ["CONTRIBUTE", "CONFIRM", "SELECT"],
      }));
      const categories = form.getAll("category").map((name, index) => ({
        id: `perspective-${index + 1}`,
        label: String(name).trim(),
        required: true,
        requiresResolution: form.has(`resolution-${index}`),
        minimumLength: 10,
      }));
      if (
        categories.some((c) => !c.label) ||
        new Set(categories.map((c) => c.label)).size !== categories.length
      ) {
        throw new Error("Give each perspective a distinct name.");
      }
      start({
        id: id(),
        issue: {
          title: String(form.get("title")).trim(),
          description: String(form.get("description")).trim(),
        },
        participants,
        categories,
        requiredContributorIds: participants.map((p) => p.id),
        requiredConfirmerIds: participants.map((p) => p.id),
      });
    }),
  );
  document.querySelectorAll("[data-example]").forEach((button) =>
    button.addEventListener(
      "click",
      safe(() => loadExample(button.dataset.example)),
    ),
  );
}
function start(config) {
  session = createSession(config);
  events = [];
  draft = null;
  actorId = config.participants[0].id;
  persist();
  render();
}
function loadExample(domain) {
  const technical = domain === "architecture";
  const participants = ["Alex", "Sam"].map((name, index) => ({
    id: `person-${index + 1}`,
    name,
    kind: "HUMAN",
    role: index === 0 ? "facilitator" : "participant",
    permissions:
      index === 0
        ? ["CONTRIBUTE", "CONFIRM", "SELECT", "SYNTHESIZE", "CLOSE", "REOPEN"]
        : ["CONTRIBUTE", "CONFIRM", "SELECT"],
  }));
  start({
    id: id(),
    issue: technical
      ? {
          title: "Choose a background job architecture",
          description:
            "Compare a managed queue with an in-process worker. We need reliable processing, a manageable operating cost, and a reversible first release.",
        }
      : {
          title: "Plan a shared neighborhood garden",
          description:
            "Create a shared garden that volunteers can maintain without excluding neighbors with limited free time.",
        },
    participants,
    categories: ["Possibilities", "Concerns", "Suggestions"].map((label, index) => ({
      id: `perspective-${index + 1}`,
      label,
      required: true,
      requiresResolution: index === 1,
      minimumLength: 10,
    })),
    requiredContributorIds: participants.map((p) => p.id),
    requiredConfirmerIds: participants.map((p) => p.id),
  });
  const texts = technical
    ? [
        [
          "A managed queue could make retries and recovery more reliable.",
          "The team has limited time to operate another service.",
          "Run a small pilot and measure recovery time and operating effort.",
        ],
        [
          "An in-process worker would keep the initial release simple.",
          "Jobs must survive process restarts and must not run twice.",
          "Use persistent job records and test restarts before choosing an approach.",
        ],
      ]
    : [
        [
          "A garden could bring neighbors together and provide fresh food.",
          "Maintenance may fall on the same few volunteers each week.",
          "Begin with a small plot and rotate maintenance responsibilities.",
        ],
        [
          "There could be a place for people of different ages to learn together.",
          "People with limited mobility or time might be excluded.",
          "Offer accessible raised beds and flexible ways to contribute.",
        ],
      ];
  participants.forEach((participant, i) => {
    actorId = participant.id;
    session.config.categories.forEach((category, j) =>
      execute({
        type: "CONTRIBUTE",
        contribution: {
          id: id(),
          participantId: actorId,
          categoryId: category.id,
          text: texts[i][j],
        },
      }),
    );
  });
  actorId = participants[0].id;
  render();
}
function render() {
  if (!session) {
    renderSetup();
    return;
  }
  const terminal = ["OPTION_SELECTED", "CLOSED", "CANCELLED"].includes(session.stage);
  renderTools();
  const step =
    session.stage === "COLLECTING" ? 0 : session.stage === "AWAITING_CONFIRMATION" ? 1 : 2;
  app.innerHTML = `<div class="intro"><p class="eyebrow">${escape(labels[session.stage])}</p><h1>${escape(session.config.issue.title)}</h1><p>${escape(session.config.issue.description)}</p></div>
    <div class="layout"><aside class="rail">${["Gather", "Review", "Decide"].map((name, index) => `<div class="step ${index === step ? "active" : ""}"><span>0${index + 1}</span>${name}</div>`).join("")}
    <div class="participant"><label for="actor">Participating as</label><select id="actor">${session.config.participants.map((p) => `<option value="${escape(p.id)}" ${actorId === p.id ? "selected" : ""}>${escape(p.name || p.id)}${p.role === "facilitator" ? " · facilitator" : ""}</option>`).join("")}</select><p class="note">Participant switching is for local testing.</p></div></aside><section id="workspace"></section></div>`;
  document.querySelector("#actor").addEventListener("change", (event) => {
    actorId = event.target.value;
    render();
  });
  bind("new", () => {
    if (
      window.confirm("Start a new conversation? Export this record first if you want to keep it.")
    ) {
      localStorage.removeItem(key);
      session = null;
      events = [];
      draft = null;
      errorBox.hidden = true;
      render();
    }
  });
  bind("export", () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ protocolVersion: 1, config: session.config, events }, null, 2)], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "deliberation-record.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  if (terminal) {
    renderOutcome();
  } else if (session.stage === "COLLECTING" && !draft) {
    renderGather();
  } else if (draft) {
    renderDraft();
  } else {
    renderReview();
  }
  updateAiButtons();
}
function records() {
  return session.contributions
    .map(
      (c) =>
        `<div class="record"><div class="source">${escape(participantName(c.participantId))} · ${escape(categoryName(c.categoryId))}</div><p class="quote">${escape(c.text)}</p></div>`,
    )
    .join("");
}
function renderGather() {
  const status = contributionStatus(session);
  const workspace = document.querySelector("#workspace");
  const actor = session.config.participants.find((p) => p.id === actorId);
  workspace.innerHTML = `<div class="panel"><h2>Your perspective</h2><p>Be specific about what matters to you. Earlier contributions remain in the record.</p><form id="contribution-form">${session.config.categories.map((c) => `<label for="field-${escape(c.id)}">${escape(c.label || c.id)}</label><textarea id="field-${escape(c.id)}" name="${escape(c.id)}" minlength="10" maxlength="2000" required></textarea>`).join("")}<div class="actions"><button>Record perspective</button></div></form></div>
    <div class="flat"><h2>What the group has shared</h2>${session.contributions.length ? records() : "<p>No perspectives recorded yet. Start with yours, then switch participants.</p>"}
    <div class="status-list">${session.config.participants.map((p) => `<span>${escape(p.name || p.id)} · ${session.config.categories.every((c) => session.contributions.some((r) => r.participantId === p.id && r.categoryId === c.id)) ? "recorded" : "waiting"}</span>`).join("")}</div>
    ${actor.permissions.includes("SYNTHESIZE") ? `<div class="actions"><button data-action="ai-draft" data-ready="${status.complete}" data-label="Draft with AI">Draft with AI</button><button class="secondary" data-action="draft" ${status.complete ? "" : "disabled"}>Draft shared options</button></div><p class="note" data-ai-status></p><p class="note">Every participant’s perspective is needed before drafting.</p>` : "<p class='note'>The facilitator can draft options once everyone has contributed.</p>"}${actor.permissions.includes("CLOSE") ? "<div class='actions'><button class='secondary' data-action='close'>Close without agreement</button></div>" : ""}</div>`;
  document.querySelector("#contribution-form").addEventListener(
    "submit",
    safe((event) => {
      const form = new FormData(event.target);
      // Validate the full form before accepting any commands.
      if (session.contributions.length + session.config.categories.length > 512) {
        throw new Error(
          "This conversation has reached its contribution limit. Export the record and start a new conversation.",
        );
      }
      const values = session.config.categories.map((category) => ({
        category,
        text: String(form.get(category.id)).trim(),
      }));
      if (values.some((v) => v.text.length < 10 || v.text.length > 2000)) {
        throw new Error("Each perspective needs between 10 and 2,000 characters.");
      }
      values.forEach(({ category, text }) =>
        execute({
          type: "CONTRIBUTE",
          contribution: { id: id(), participantId: actorId, categoryId: category.id, text },
        }),
      );
      render();
    }),
  );
  bind("draft", () => {
    makeDraft();
    render();
  });
  bind("ai-draft", draftWithAi);
  bind("close", () => reasonCommand("CLOSE"));
}
function blankOption() {
  return {
    id: id(),
    title: "",
    description: "",
    conditions: [{ text: "", sourceIds: [] }],
    addressedSourceIds: [],
    unresolvedSourceIds: resolutionSources().map((c) => c.id),
  };
}
function resolutionSources() {
  return session.contributions.filter(
    (c) =>
      session.config.categories.find((category) => category.id === c.categoryId)
        ?.requiresResolution,
  );
}
function makeDraft() {
  const previous = currentSynthesis(session);
  draft = previous
    ? structuredClone(previous)
    : {
        summary: session.contributions.map((c) => ({ text: c.text, sourceIds: [c.id] })),
        tensions: [],
        options: [blankOption()],
      };
  draft.id = id();
  draft.provenance = {
    method: "MANUAL",
    provider: actorId,
    model: "none",
    templateVersion: "manual-web-1",
  };
}
function sourceChecks(selected, prefix) {
  return `<div class="checks">${session.contributions.map((c) => `<label><input type="checkbox" data-source="${escape(c.id)}" data-prefix="${escape(prefix)}" ${selected.includes(c.id) ? "checked" : ""}>${escape(sourceLabel(c))}</label>`).join("")}</div>`;
}
function renderDraft() {
  const workspace = document.querySelector("#workspace");
  workspace.innerHTML = `<h2>Draft the shared understanding</h2><p>${draft.provenance.method === "MODEL" ? `AI draft from ${escape(draft.provenance.model)}. Check every perspective, condition, and unresolved concern before sharing. Edits retain its AI provenance.` : "Start with the original perspectives, keep disagreement visible, and write concrete options."}</p><form id="draft-form">
    <div class="panel"><h3>Perspectives in the synthesis</h3>${draft.summary.map((item, index) => `<label for="summary-${index}">${item.sourceIds.map((sourceId) => escape(sourceLabel(session.contributions.find((c) => c.id === sourceId)))).join(" / ")}</label><textarea id="summary-${index}" data-summary="${index}" required maxlength="3000">${escape(item.text)}</textarea>`).join("")}</div>
    <div class="panel"><h3>Unresolved tensions</h3><p class="note">Record incompatible positions and link them to the original perspectives.</p>${draft.tensions.map((tension, index) => `<div class="condition"><label for="tension-${index}">Tension ${index + 1}</label><textarea id="tension-${index}" data-tension="${index}" required maxlength="3000">${escape(tension.text)}</textarea><details><summary>Link original perspectives</summary>${sourceChecks(tension.sourceIds, `tension-${index}`)}</details></div>`).join("")}<div class="actions"><button type="button" class="secondary" data-action="add-tension">Add tension</button></div></div>
    ${draft.options
      .map(
        (
          option,
          index,
        ) => `<div class="panel"><h3>Option ${index + 1}</h3><label for="option-title-${index}">Name</label><input id="option-title-${index}" data-option-title="${index}" required maxlength="180" value="${escape(option.title)}"><label for="option-description-${index}">What would happen?</label><textarea id="option-description-${index}" data-option-description="${index}" required maxlength="3000">${escape(option.description)}</textarea>
    ${option.conditions.map((condition, ci) => `<div class="condition"><label for="condition-${index}-${ci}">Condition ${ci + 1}</label><textarea id="condition-${index}-${ci}" data-condition="${index}-${ci}" required maxlength="3000">${escape(condition.text)}</textarea><details><summary>Link the perspectives this condition responds to</summary>${sourceChecks(condition.sourceIds, `condition-${index}-${ci}`)}</details></div>`).join("")}
    <div class="actions"><button type="button" class="secondary" data-action="add-condition" data-option="${index}" ${option.conditions.length >= 8 ? "disabled" : ""}>Add condition</button></div>
    ${resolutionSources()
      .map(
        (c) =>
          `<label for="resolution-${index}-${escape(c.id)}">${escape(sourceLabel(c))}</label><select id="resolution-${index}-${escape(c.id)}" data-resolution="${index}" data-contribution="${escape(c.id)}"><option value="unresolved" ${option.unresolvedSourceIds.includes(c.id) ? "selected" : ""}>Remains unresolved</option><option value="addressed" ${option.addressedSourceIds.includes(c.id) ? "selected" : ""}>Addressed by a linked condition</option></select>`,
      )
      .join("")}</div>`,
      )
      .join("")}
    <div class="actions"><button type="button" class="secondary" data-action="add-option" ${draft.options.length >= 4 ? "disabled" : ""}>Add another option</button><button>Share for confirmation</button><button type="button" class="secondary" data-action="discard-draft">Discard draft</button></div></form>`;
  const capture = () => {
    document.querySelectorAll("[data-summary]").forEach((el) => {
      draft.summary[Number(el.dataset.summary)].text = el.value.trim();
    });
    document.querySelectorAll("[data-tension]").forEach((el) => {
      draft.tensions[Number(el.dataset.tension)].text = el.value.trim();
    });
    document.querySelectorAll("[data-option-title]").forEach((el) => {
      draft.options[Number(el.dataset.optionTitle)].title = el.value.trim();
    });
    document.querySelectorAll("[data-option-description]").forEach((el) => {
      draft.options[Number(el.dataset.optionDescription)].description = el.value.trim();
    });
    document.querySelectorAll("[data-condition]").forEach((el) => {
      const [oi, ci] = el.dataset.condition.split("-").map(Number);
      draft.options[oi].conditions[ci].text = el.value.trim();
    });
    draft.tensions.forEach((tension, index) => {
      tension.sourceIds = [
        ...document.querySelectorAll(`[data-prefix="tension-${index}"]:checked`),
      ].map((el) => el.dataset.source);
    });
    draft.options.forEach((option, oi) => {
      option.conditions.forEach((condition, ci) => {
        condition.sourceIds = [
          ...document.querySelectorAll(`[data-prefix="condition-${oi}-${ci}"]:checked`),
        ].map((el) => el.dataset.source);
      });
      const resolutions = [...document.querySelectorAll(`[data-resolution="${oi}"]`)];
      const resolutionIds = new Set(resolutions.map((el) => el.dataset.contribution));
      option.addressedSourceIds = [
        ...option.addressedSourceIds.filter((sourceId) => !resolutionIds.has(sourceId)),
        ...resolutions
          .filter((el) => el.value === "addressed")
          .map((el) => el.dataset.contribution),
      ];
      option.unresolvedSourceIds = [
        ...option.unresolvedSourceIds.filter((sourceId) => !resolutionIds.has(sourceId)),
        ...resolutions
          .filter((el) => el.value === "unresolved")
          .map((el) => el.dataset.contribution),
      ];
    });
  };
  document.querySelector("#draft-form").addEventListener("input", capture);
  document.querySelector("#draft-form").addEventListener("change", capture);
  document.querySelector("#draft-form").addEventListener(
    "submit",
    safe(() => {
      capture();
      if (draft.provenance.method === "MANUAL") {
        draft.provenance.provider = actorId;
      }
      execute({ type: "SYNTHESIZE", synthesis: draft });
      draft = null;
      render();
    }),
  );
  bind("add-tension", () => {
    capture();
    draft.tensions.push({ text: "", sourceIds: [] });
    render();
  });
  bind("add-option", () => {
    capture();
    draft.options.push(blankOption());
    render();
  });
  bind("add-condition", (event) => {
    capture();
    draft.options[Number(event.currentTarget.dataset.option)].conditions.push({
      text: "",
      sourceIds: [],
    });
    render();
  });
  bind("discard-draft", () => {
    draft = null;
    render();
  });
}
function optionHtml(option, selectable = false) {
  const unresolved = option.unresolvedSourceIds.map((sourceId) =>
    session.contributions.find((c) => c.id === sourceId),
  );
  return `<article class="panel"><h3>${escape(option.title)}</h3><p>${escape(option.description)}</p><ul>${option.conditions
    .map(
      (c) =>
        `<li>${escape(c.text)}<small>Responds to: ${c.sourceIds
          .map((sourceId) => {
            const source = session.contributions.find((c) => c.id === sourceId);
            return escape(
              `${participantName(source.participantId)} · ${categoryName(source.categoryId)}`,
            );
          })
          .join(", ")}</small></li>`,
    )
    .join(
      "",
    )}</ul>${unresolved.length ? `<details open><summary>${unresolved.length} unresolved perspective${unresolved.length === 1 ? "" : "s"}</summary>${unresolved.map((c) => `<p class="quote">${escape(sourceLabel(c))}</p>`).join("")}</details>` : "<p class='note'>Every recorded concern has a linked response. Participants still need to assess whether it is adequate.</p>"}${selectable ? `<div class="actions"><button data-action="select" data-option-id="${escape(option.id)}">Choose this option</button></div>` : ""}</article>`;
}
function renderReview() {
  const synthesis = currentSynthesis(session);
  const actor = session.config.participants.find((p) => p.id === actorId);
  const latest = session.confirmations.filter((c) => c.synthesisId === session.synthesisId);
  document.querySelector("#workspace").innerHTML =
    `<h2>Review the shared understanding</h2><p>Confirmation means the synthesis represents your perspective. Read the conditions and unresolved concerns before choosing an option.</p>
    <div class="panel">${synthesis.summary
      .map(
        (item) =>
          `<div class="record"><div class="source">${item.sourceIds
            .map((sourceId) => {
              const c = session.contributions.find((c) => c.id === sourceId);
              return escape(`${participantName(c.participantId)} · ${categoryName(c.categoryId)}`);
            })
            .join(", ")}</div><p class="quote">${escape(item.text)}</p></div>`,
      )
      .join(
        "",
      )}${synthesis.tensions.length ? `<div class="flat"><h3>Tensions that remain</h3>${synthesis.tensions.map((t) => `<p class="quote">${escape(t.text)}</p>`).join("")}</div>` : ""}</div>
    ${synthesis.options.map((option) => optionHtml(option, session.stage === "OPTIONS_READY" && actor.permissions.includes("SELECT"))).join("")}
    <div class="panel"><h3>Your response</h3><form id="confirmation-form"><label for="decision">Does this represent your perspective?</label><select id="decision" name="decision"><option value="CONFIRM">Confirm the synthesis</option><option value="MODIFY">Request a revision</option><option value="DISSENT">Record disagreement</option><option value="ABSTAIN">Abstain</option></select><label for="detail">Explanation (required for revision or disagreement)</label><textarea id="detail" name="detail" maxlength="2000"></textarea><div class="actions"><button>Record response</button></div></form>
    <div class="status-list">${session.config.participants.map((p) => `<span>${escape(p.name || p.id)} · ${escape(latest.find((c) => c.participantId === p.id)?.decision.toLowerCase() || "awaiting response")}</span>`).join("")}</div>
    ${latest
      .filter((c) => c.detail)
      .map(
        (c) =>
          `<p class="decision-detail"><strong>${escape(participantName(c.participantId))}:</strong> ${escape(c.detail)}</p>`,
      )
      .join("")}</div>
    <details><summary>Original contributions</summary>${records()}</details>
    ${actor.permissions.includes("SYNTHESIZE") && latest.some((c) => c.decision === "MODIFY") ? "<div class='actions'><button data-action='ai-draft' data-ready='true' data-label='Revise with AI'>Revise with AI</button><button class='secondary' data-action='revise'>Revise the synthesis</button></div><p class='note' data-ai-status></p>" : ""}
    ${actor.permissions.includes("CLOSE") ? "<div class='actions'><button class='secondary' data-action='close'>Close without agreement</button><button class='secondary' data-action='reopen'>Reopen perspectives</button></div>" : ""}`;
  document.querySelector("#confirmation-form").addEventListener(
    "submit",
    safe((event) => {
      const form = new FormData(event.target);
      execute({
        type: "CONFIRM",
        synthesisId: synthesis.id,
        decision: form.get("decision"),
        detail: String(form.get("detail")).trim(),
      });
      render();
    }),
  );
  bind("select", (event) => {
    execute({
      type: "SELECT",
      synthesisId: synthesis.id,
      optionId: event.currentTarget.dataset.optionId,
    });
    render();
  });
  bind("revise", () => {
    makeDraft();
    render();
  });
  bind("ai-draft", draftWithAi);
  bind("close", () => reasonCommand("CLOSE"));
  bind("reopen", () => reasonCommand("REOPEN"));
}
function reasonCommand(type) {
  const reason = window.prompt(
    type === "REOPEN"
      ? "Why are you reopening this conversation?"
      : "Why is the group closing without agreement?",
  );
  if (reason === null) {
    return;
  }
  execute({ type, reason });
  draft = null;
  render();
}
function renderOutcome() {
  const synthesis = currentSynthesis(session);
  const selected = synthesis?.options.find((o) => o.id === session.outcome?.optionId);
  document.querySelector("#workspace").innerHTML =
    `<div class="outcome"><p class="eyebrow">${escape(labels[session.stage])}</p><h2>${escape(selected?.title || "The conversation has closed")}</h2><p>${escape(session.outcome?.reason || `Selected by ${participantName(session.outcome.actorId)} after every participant confirmed the synthesis.`)}</p></div>${selected ? optionHtml(selected) : ""}<details><summary>Original contributions</summary>${records()}</details><p class="note">Selection records the group’s chosen direction. It does not create an agreement or enforce any condition.</p>${session.stage !== "CANCELLED" && session.config.participants.find((p) => p.id === actorId).permissions.includes("REOPEN") ? "<div class='actions'><button class='secondary' data-action='reopen'>Reopen the conversation</button></div>" : ""}`;
  bind("reopen", () => reasonCommand("REOPEN"));
}

try {
  const saved = localStorage.getItem(key);
  if (saved) {
    const record = JSON.parse(saved);
    session = project(record.config, record.events);
    events = record.events;
    actorId = session.config.participants[0].id;
  }
} catch {
  showError(new Error("The saved record could not be restored. Start a new conversation."));
}
render();
document
  .querySelector("#ai-settings-close")
  .addEventListener("click", () => document.querySelector("#ai-settings").close());
document.querySelector("#ai-settings").addEventListener("close", () => {
  document.querySelector("#ai-key").value = "";
});
document.querySelector("#ai-settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.target.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    aiStatus = await aiRequest("/api/ai/configure", {
      apiKey: document.querySelector("#ai-key").value.trim(),
      model: document.querySelector("#ai-model").value.trim(),
    });
    document.querySelector("#ai-key").value = "";
    document.querySelector("#ai-settings").close();
    // Update just the header and status, leaving unsaved form values intact.
    document.querySelector('[data-action="ai-settings"]').textContent = "AI settings · key loaded";
    updateAiButtons();
  } catch (error) {
    const output = document.querySelector("#ai-settings-error");
    output.textContent =
      error.code === "AI_KEY_REQUIRED"
        ? "Enter an OpenAI API key."
        : "Settings could not be saved. Check the key, model name, and local server.";
    output.hidden = false;
  } finally {
    submit.disabled = false;
  }
});
fetch("/api/ai/status")
  .then((response) => (response.ok ? response.json() : null))
  .then((status) => {
    if (status) {
      aiStatus = status;
      document.querySelector('[data-action="ai-settings"]').textContent = aiStatus.configured
        ? "AI settings · key loaded"
        : "AI settings";
      updateAiButtons();
    }
  })
  .catch(() => {});
