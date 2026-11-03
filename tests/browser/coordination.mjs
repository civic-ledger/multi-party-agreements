// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createAppServer } from "../../web/server.mjs";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "shared-agreement-browser-"));
const beginning = new Date();
let at = beginning.toISOString(),
  aiCalls = 0;
const firstExpiry = new Date(beginning.getTime() + 86_400_000),
  renewedExpiry = new Date(beginning.getTime() + 3 * 86_400_000);
const inputTime = (date) => date.toISOString().slice(0, 16);
const server = createAppServer({
  directory,
  now: () => at,
  apiKey: "sk-synthetic-shared-test",
  fetchImpl: async (url, options) => {
    aiCalls++;
    const input = JSON.parse(JSON.parse(options.body).input),
      ids = input.contributions.map((c) => c.id);
    assert.equal(input.coordinationContext.kind, "DONOR_COORDINATION");
    assert.equal(input.coordinationContext.fundingRule, "ALL_OR_NOTHING");
    assert.equal(input.coordinationContext.pledges.length, 2);
    const concerns = input.contributions
      .filter(
        (c) => input.categories.find((category) => category.id === c.categoryId).requiresResolution,
      )
      .map((c) => c.id);
    const artifact = {
      summary: input.contributions.map((c) => ({ text: c.text, sourceIds: [c.id] })),
      tensions: [],
      options: [
        {
          id: "renewed-agreement",
          title: "Review renewed commitments together",
          description:
            "Renew current offers, verify reservations, and collect fresh agreement acceptance.",
          conditions: [
            {
              text: "Allocate only after the full target has verified reservations and current party acceptance.",
              sourceIds: ids,
            },
          ],
          addressedSourceIds: concerns,
          unresolvedSourceIds: [],
        },
        {
          id: "wait-for-capacity",
          title: "Pause until commitments are current",
          description: "Keep offers separate while resolving remaining conditions.",
          conditions: [
            { text: "Reconfirm every changed offer before resuming allocation.", sourceIds: ids },
          ],
          addressedSourceIds: [],
          unresolvedSourceIds: concerns,
        },
      ],
    };
    return new Response(
      JSON.stringify({
        id: "shared-response",
        status: "completed",
        model: "gpt-4.1-mini-test",
        output: [
          { type: "message", content: [{ type: "output_text", text: JSON.stringify(artifact) }] },
        ],
      }),
    );
  },
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.DELIBERATION_CHROME_PATH,
  headless: true,
});
const contexts = [],
  errors = [];
async function open(url) {
  const context = await browser.newContext({
    viewport: { width: 1365, height: 1000 },
    timezoneId: "UTC",
  });
  contexts.push(context);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  return page;
}
async function refresh(page) {
  await page.getByRole("button", { name: "Refresh record", exact: true }).click();
  await page.locator("#metrics .metric").first().waitFor();
}
async function tab(page, name) {
  await page.getByRole("button", { name, exact: true }).click();
}
async function offer(page, amount, deadline, description, condition = "") {
  await page.locator("#amount").fill(amount);
  await page.locator("#expires").fill(inputTime(deadline));
  await page.locator("#description").fill(description);
  await page.locator("#conditions").fill(condition);
}
async function proofAction(page, name, text) {
  page.once("dialog", (dialog) => dialog.accept(text));
  await page.getByRole("button", { name, exact: true }).first().click();
}
try {
  const coordinator = await open(origin + "/coordination.html");
  await coordinator.locator("#target").fill("100.00");
  await coordinator.getByRole("button", { name: "Create shared workspace", exact: true }).click();
  await coordinator.getByRole("heading", { name: "Allocation blocked", exact: true }).waitFor();
  const invite = async (name) =>
    coordinator.getByLabel(`${name} access link`, { exact: true }).inputValue();
  const donorAUrl = await invite("Donor A"),
    donorBUrl = await invite("Donor B"),
    recipientUrl = await invite("Recipient"),
    verifierUrl = await invite("Verifier");
  const donorA = await open(donorAUrl),
    donorB = await open(donorBUrl),
    recipient = await open(recipientUrl),
    verifier = await open(verifierUrl);
  assert.equal(
    donorA.url().includes("access="),
    false,
    "Access fragments are removed after joining",
  );
  assert.equal(
    await donorA.locator("#actor").count(),
    0,
    "There is no participant impersonation dropdown",
  );
  await tab(donorA, "Offers & conditions");
  await offer(
    donorA,
    "100.00",
    firstExpiry,
    "I announce support for the full outcome, conditional on a current delivery plan.",
    "Verify that the outcome delivery plan is current.",
  );
  await donorA.locator("input[name=publish]").check();
  await donorA.getByRole("button", { name: "Record donor position", exact: true }).click();
  await donorA.getByText("Conditional offer", { exact: true }).waitFor();
  await refresh(donorB);
  await tab(donorB, "Offers & conditions");
  await donorB
    .locator("#description")
    .fill("I am holding back because Donor A appears to cover the whole need.");
  await donorB.locator("input[name=dependency]").check();
  await donorB.getByRole("button", { name: "Record donor position", exact: true }).click();
  await refresh(coordinator);
  assert.match(await coordinator.locator("#metrics").innerText(), /Conditional offers/);
  assert.equal(
    await coordinator.getByRole("heading", { name: "Allocation ready", exact: true }).count(),
    0,
  );
  at = new Date(firstExpiry.getTime() + 2000).toISOString();
  await refresh(recipient);
  await tab(recipient, "Offers & conditions");
  await recipient.getByText("Expired", { exact: true }).waitFor();
  await refresh(donorB);
  await tab(donorB, "Changes");
  await donorB
    .getByText(
      "The availability deadline passed. This offer or reservation no longer covers the outcome.",
      { exact: true },
    )
    .waitFor();
  await donorB.getByRole("button", { name: "Acknowledge change", exact: true }).last().click();
  await tab(donorB, "Offers & conditions");
  assert.ok(
    (await donorB.locator("#workspace").innerText()).includes("position needs donor review"),
  );
  await refresh(donorA);
  await donorA.getByRole("button", { name: "Revise offer", exact: true }).click();
  await offer(
    donorA,
    "60.00",
    renewedExpiry,
    "I renew my offer at sixty with a new deadline and a verified delivery plan.",
    "Verify that the outcome delivery plan is current.",
  );
  await donorA.getByRole("button", { name: "Publish current offer terms", exact: true }).click();
  await refresh(donorB);
  await donorB.getByRole("button", { name: "Turn intention into offer", exact: true }).click();
  await offer(
    donorB,
    "40.00",
    renewedExpiry,
    "I now offer forty alongside Donor A's renewed support.",
    "Verify that the outcome delivery plan is current.",
  );
  await donorB.getByRole("button", { name: "Publish current offer terms", exact: true }).click();
  await refresh(recipient);
  // Wait for each rendered result before accepting the next offer.
  for (const remaining of [2, 1]) {
    await recipient.waitForFunction(
      (count) => document.querySelectorAll('[data-action="accept-offer"]').length === count,
      remaining,
    );
    await recipient
      .getByRole("button", { name: "Accept conditional offer", exact: true })
      .first()
      .click();
  }
  await recipient.waitForFunction(
    () => document.querySelectorAll('[data-action="accept-offer"]').length === 0,
  );
  await refresh(verifier);
  await tab(verifier, "Offers & conditions");
  await proofAction(
    verifier,
    "Verify condition",
    "Independent review confirms the current outcome plan.",
  );
  await proofAction(
    verifier,
    "Verify condition",
    "Independent review confirms the current outcome plan.",
  );
  await refresh(donorA);
  await proofAction(
    donorA,
    "Declare reservation evidence",
    "Donor A's reservation evidence reference for sixty.",
  );
  await refresh(verifier);
  await verifier.getByRole("button", { name: "Verify reservation", exact: true }).click();
  await refresh(donorB);
  await proofAction(
    donorB,
    "Declare reservation evidence",
    "Donor B's reservation evidence reference for forty.",
  );
  await refresh(verifier);
  await verifier.getByRole("button", { name: "Verify reservation", exact: true }).click();
  await refresh(coordinator);
  await coordinator
    .getByRole("button", { name: "Propose agreement for acceptance", exact: true })
    .click();
  await coordinator.getByRole("heading", { name: "Agreement revision 1", exact: true }).waitFor();
  for (const person of [recipient, donorA]) {
    await refresh(person);
    await tab(person, "Agreement");
    await person.getByRole("button", { name: "Accept agreement revision 1", exact: true }).click();
  }
  await refresh(coordinator);
  await coordinator.getByRole("heading", { name: "Allocation blocked", exact: true }).waitFor();
  await refresh(donorB);
  await tab(donorB, "Agreement");
  await donorB.getByRole("button", { name: "Accept agreement revision 1", exact: true }).click();
  await refresh(coordinator);
  await coordinator.getByRole("heading", { name: "Allocation ready", exact: true }).waitFor();
  await mkdir("outputs/deliberation", { recursive: true });
  await coordinator.screenshot({
    path: "outputs/deliberation/shared-agreement-ready.png",
    fullPage: true,
    mask: [coordinator.locator(".invite-secret")],
  });
  await coordinator
    .locator("#terms")
    .fill("These unsaved agreement edits should survive another participant's change.");
  await refresh(donorA);
  await tab(donorA, "Offers & conditions");
  await donorA.getByRole("button", { name: "Revise offer", exact: true }).click();
  await offer(
    donorA,
    "70.00",
    renewedExpiry,
    "The amount and terms have changed; everyone needs to review again.",
    "Verify the updated outcome plan before reservation.",
  );
  await donorA.getByRole("button", { name: "Publish current offer terms", exact: true }).click();
  await coordinator
    .getByText("The shared record changed. Funding totals are current", { exact: false })
    .waitFor();
  assert.equal(
    await coordinator.locator("#terms").inputValue(),
    "These unsaved agreement edits should survive another participant's change.",
  );
  await coordinator.getByRole("heading", { name: "Allocation blocked", exact: true }).waitFor();
  await refresh(coordinator);
  await coordinator.getByText("Changed · rebuild and reconfirm", { exact: true }).waitFor();
  await coordinator.getByRole("heading", { name: "Allocation blocked", exact: true }).waitFor();
  for (const person of [recipient, donorA, donorB]) {
    await refresh(person);
    await tab(person, "Deliberation");
    await person
      .locator("#perspective-priorities")
      .fill("The shared outcome matters, and support must remain current.");
    await person
      .locator("#perspective-concerns")
      .fill("A promise can expire before allocation, affecting others.");
    await person
      .locator("#perspective-suggestions")
      .fill("Verify reservation evidence and reconfirm revised terms.");
    await person.getByRole("button", { name: "Record perspective", exact: true }).click();
    await person.getByText("Original perspectives", { exact: false }).waitFor();
  }
  await refresh(coordinator);
  await tab(coordinator, "Deliberation");
  await coordinator.getByRole("button", { name: "Draft with AI", exact: true }).click();
  await coordinator
    .getByRole("heading", { name: "Review the proposed approach", exact: true })
    .waitFor();
  assert.equal(aiCalls, 1);
  await coordinator
    .getByRole("button", { name: "Share synthesis for confirmation", exact: true })
    .click();
  for (const person of [recipient, donorA, donorB]) {
    await refresh(person);
    await person.getByRole("button", { name: "Record synthesis response", exact: true }).click();
  }
  await refresh(coordinator);
  await coordinator
    .getByRole("button", { name: "Select this approach", exact: true })
    .first()
    .click();
  await coordinator
    .getByRole("heading", { name: "Approach selected, agreement not yet formed", exact: true })
    .waitFor();
  await tab(coordinator, "Agreement");
  await coordinator.getByRole("heading", { name: "Allocation blocked", exact: true }).waitFor();
  const download = coordinator.waitForEvent("download");
  await coordinator.getByRole("button", { name: "Export record", exact: true }).click();
  assert.equal((await download).suggestedFilename(), "multi-party-agreement.json");
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  contexts.push(mobileContext);
  const mobile = await mobileContext.newPage();
  await mobile.goto(donorBUrl);
  await mobile.locator("#metrics").waitFor();
  assert.ok(
    await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "Shared app has no mobile overflow",
  );
  await mobile.screenshot({
    path: "outputs/deliberation/shared-agreement-mobile.png",
    fullPage: true,
  });
  assert.deepEqual(errors, []);
  console.log(
    "Shared browser test passed across five separate participant contexts: expiry impact, renewed offers, recipient acceptance, verification, unanimous agreement, change invalidation, AI deliberation, and mobile layout.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
