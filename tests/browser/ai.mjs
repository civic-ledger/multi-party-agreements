// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createAppServer } from "../../web/server.mjs";

const syntheticKey = "sk-browser-synthetic-key";
let calls = 0;
const directory = await mkdtemp(join(tmpdir(), "deliberation-ai-web-"));
const server = createAppServer({
  directory,
  fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(options.headers.authorization, `Bearer ${syntheticKey}`);
    const input = JSON.parse(JSON.parse(options.body).input);
    if (calls === 3) {
      return new Response(`Quota error includes ${syntheticKey}`, { status: 429 });
    }
    if (calls === 2) {
      assert.equal(input.modificationRequests.length, 1);
      assert.equal(input.previousSynthesis.provenance.method, "MODEL");
    }
    const ids = input.contributions.map((c) => c.id);
    const concerns = input.contributions
      .filter(
        (c) => input.categories.find((category) => category.id === c.categoryId).requiresResolution,
      )
      .map((c) => c.id);
    const artifact = {
      // Grouped sources deliberately test that the editor doesn't assume one row per source.
      summary: [
        {
          text: input.contributions
            .slice(0, 2)
            .map((c) => c.text)
            .join(" "),
          sourceIds: ids.slice(0, 2),
        },
        ...input.contributions.slice(2).map((c) => ({ text: c.text, sourceIds: [c.id] })),
      ],
      tensions: [
        {
          text: "Reliability and operating effort pull in different directions.",
          sourceIds: concerns,
        },
      ],
      options: [
        {
          id: `trial-${calls}`,
          title: calls === 2 ? "Pilot with explicit recovery tests" : "Try a reversible pilot",
          description: "Run a limited trial before making a permanent choice.",
          conditions: [
            {
              text: "Limit the pilot to one week and test job recovery before expanding it.",
              sourceIds: ids,
            },
          ],
          addressedSourceIds: concerns,
          unresolvedSourceIds: [],
        },
      ],
    };
    return new Response(
      JSON.stringify({
        id: `response-${calls}`,
        status: "completed",
        model: "gpt-4.1-mini-test",
        output: [
          { type: "message", content: [{ type: "output_text", text: JSON.stringify(artifact) }] },
        ],
      }),
    );
  },
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.DELIBERATION_CHROME_PATH,
  headless: true,
});
try {
  const context = await browser.newContext({ viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole("button", { name: "Technical architecture", exact: true }).click();
  await page.getByRole("button", { name: "Draft with AI", exact: true }).click();
  await page.getByRole("heading", { name: "AI settings", exact: true }).waitFor();
  await page.locator("#ai-key").fill(syntheticKey);
  await page.locator("#ai-model").fill("gpt-4.1-mini");
  await page.getByRole("button", { name: "Save for this run", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#ai-key").inputValue(), "");
  await page.getByRole("button", { name: "Draft with AI", exact: true }).click();
  await page.getByText(/AI draft from gpt-4.1-mini-test/).waitFor();
  assert.equal(calls, 1);
  const original = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("deliberation-workspace-v1")),
  );
  assert.equal(original.events.length, 6, "An AI draft does not record or approve itself");
  assert.equal(JSON.stringify(original).includes(syntheticKey), false);
  await page
    .locator("#condition-0-0")
    .fill("Review a one-week pilot, verify recovery after restarts, and measure operating effort.");
  await page.getByRole("button", { name: "Share for confirmation" }).click();
  await page.getByRole("heading", { name: "Review the shared understanding" }).waitFor();
  const recorded = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("deliberation-workspace-v1")),
  );
  assert.equal(recorded.events.at(-1).command.synthesis.provenance.provider, "openai");
  assert.equal(recorded.events.at(-1).command.synthesis.provenance.method, "MODEL");
  assert.equal(await page.getByRole("button", { name: "Choose this option" }).count(), 0);
  await page.getByRole("button", { name: "Record response" }).click();
  await page.locator("#actor").selectOption("person-2");
  await page.locator("#decision").selectOption("MODIFY");
  await page.locator("#detail").fill("Please specify the recovery test before the pilot begins.");
  await page.getByRole("button", { name: "Record response" }).click();
  await page.locator("#actor").selectOption("person-1");
  await page.getByRole("button", { name: "Revise with AI", exact: true }).click();
  await page.locator("#option-title-0").waitFor();
  assert.equal(
    await page.locator("#option-title-0").inputValue(),
    "Pilot with explicit recovery tests",
  );
  await page.getByRole("button", { name: "Share for confirmation" }).click();
  assert.equal(await page.getByRole("button", { name: "Choose this option" }).count(), 0);
  await page.getByRole("button", { name: "Record response" }).click();
  await page.locator("#actor").selectOption("person-2");
  await page.locator("#decision").selectOption("MODIFY");
  await page.locator("#detail").fill("Please also clarify the maximum operating effort.");
  await page.getByRole("button", { name: "Record response" }).click();
  await page.locator("#actor").selectOption("person-1");
  await page.getByRole("button", { name: "Revise with AI", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "OpenAI reported a rate or quota limit" })
    .waitFor();
  assert.equal(await page.getByRole("button", { name: "Revise with AI" }).isEnabled(), true);
  assert.equal((await page.locator("body").innerText()).includes(syntheticKey), false);
  await page.locator("#actor").selectOption("person-2");
  await page.locator("#decision").selectOption("CONFIRM");
  await page.getByRole("button", { name: "Record response" }).click();
  await page.getByRole("button", { name: "Choose this option" }).click();
  await page
    .getByRole("heading", { name: "Pilot with explicit recovery tests", level: 2 })
    .waitFor();
  await page.reload();
  await page
    .getByRole("heading", { name: "Pilot with explicit recovery tests", level: 2 })
    .waitFor();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export record" }).click();
  await (await download).saveAs(join(directory, "browser-export.json"));
  assert.equal(
    JSON.stringify(await page.evaluate(() => ({ ...localStorage }))).includes(syntheticKey),
    false,
  );
  assert.deepEqual(errors, []);
  await mkdir("outputs/deliberation", { recursive: true });
  await page.screenshot({ path: "outputs/deliberation/ai-selected-desktop.png", fullPage: true });
  console.log(
    "AI browser flow passed with a synthetic provider: key setup, drafting, source editing, retained provenance, revision, fresh confirmation, quota recovery, selection, reload, export.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
