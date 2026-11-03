// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppServer } from "../../web/server.mjs";
import { chromium } from "playwright";

const directory = await mkdtemp(join(tmpdir(), "deliberation-local-web-"));
const server = createAppServer({ directory });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.DELIBERATION_CHROME_PATH,
  headless: true,
});
const output = "outputs/deliberation";
await mkdir(output, { recursive: true });
try {
  const context = await browser.newContext({ viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole("heading", { name: "Make room for every perspective." }).waitFor();
  await page.screenshot({ path: `${output}/start-desktop.png`, fullPage: true });
  await page.getByRole("button", { name: "Technical architecture", exact: true }).click();
  await page.getByRole("button", { name: "Draft shared options" }).click();
  await page.locator("#option-title-0").fill("Run a small reversible pilot");
  await page
    .locator("#option-description-0")
    .fill("Test recovery and operating effort before selecting a permanent approach.");
  await page
    .locator("#condition-0-0")
    .fill("Set a one-week pilot with persistent job records and a fixed operating budget.");
  const sources = page.locator("[data-prefix='condition-0-0']");
  await page.getByText("Link the perspectives this condition responds to", { exact: true }).click();
  for (let i = 0; i < (await sources.count()); i++) {
    await sources.nth(i).check();
  }
  const resolutions = page.locator("[data-resolution='0']");
  for (let i = 0; i < (await resolutions.count()); i++) {
    await resolutions.nth(i).selectOption("addressed");
  }
  await page.getByRole("button", { name: "Share for confirmation" }).click();
  await page.getByRole("heading", { name: "Review the shared understanding" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Choose this option" }).count(), 0);
  await page.screenshot({ path: `${output}/review-desktop.png`, fullPage: true });
  await page.getByRole("button", { name: "Record response" }).click();
  assert.equal(await page.getByRole("button", { name: "Choose this option" }).count(), 0);
  await page.locator("#actor").selectOption("person-2");
  await page.locator("#decision").selectOption("ABSTAIN");
  await page.getByRole("button", { name: "Record response" }).click();
  assert.equal(await page.getByRole("button", { name: "Choose this option" }).count(), 0);
  await page.locator("#decision").selectOption("MODIFY");
  await page.locator("#detail").fill("Please specify the recovery test before the pilot begins.");
  await page.getByRole("button", { name: "Record response" }).click();
  await page.locator("#actor").selectOption("person-1");
  await page.getByRole("button", { name: "Revise the synthesis" }).click();
  await page
    .locator("#condition-0-0")
    .fill(
      "Set a one-week pilot, test process restarts, and preserve persistent job records within a fixed budget.",
    );
  await page.getByRole("button", { name: "Share for confirmation" }).click();
  assert.equal(await page.getByRole("button", { name: "Choose this option" }).count(), 0);
  await page.getByRole("button", { name: "Record response" }).click();
  assert.equal(await page.getByRole("button", { name: "Choose this option" }).count(), 0);
  await page.locator("#actor").selectOption("person-2");
  await page.getByRole("button", { name: "Record response" }).click();
  await page.getByRole("button", { name: "Choose this option" }).click();
  await page.getByRole("heading", { name: "Run a small reversible pilot", level: 2 }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "Run a small reversible pilot", level: 2 }).waitFor();
  await page.screenshot({ path: `${output}/selected-desktop.png`, fullPage: true });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export record" }).click();
  assert.equal((await download).suggestedFilename(), "deliberation-record.json");
  page.once("dialog", (dialog) => dialog.accept("New information changes the options available."));
  await page.getByRole("button", { name: "Reopen the conversation" }).click();
  await page.getByRole("heading", { name: "Your perspective", exact: true }).waitFor();
  assert.equal(await page.locator(".record").count(), 6);
  assert.deepEqual(errors, []);

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const mobilePage = await mobile.newPage();
  await mobilePage.goto(origin);
  await mobilePage.getByRole("button", { name: "Community planning" }).click();
  assert.ok(
    await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "No mobile overflow",
  );
  await mobilePage.screenshot({ path: `${output}/gather-mobile.png`, fullPage: true });
  await mobile.close();
  await context.close();
  console.log(
    "Deliberation browser flow passed: source tracing, abstention, revision, fresh confirmation, selection, reload, export, reopening, mobile layout.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
