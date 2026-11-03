// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from "node:fs/promises";

const metadata = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const gaps = [];
if (metadata.private !== false) {
  gaps.push("npm publishing remains disabled (private must be deliberately changed to false).");
}
if (["@deliberation/core", "@civic-ledger/multi-party-agreements"].includes(metadata.name)) {
  gaps.push("Confirm an owned npm name/scope and update the provisional package name.");
}
const repository =
  typeof metadata.repository === "string" ? metadata.repository : metadata.repository?.url;
if (!repository || !/^https:\/\//.test(repository)) {
  gaps.push("Set the actual public HTTPS repository URL.");
}
if (!metadata.bugs?.url || !/^https:\/\//.test(metadata.bugs.url)) {
  gaps.push("Set the issue-tracker URL for that repository.");
}
if (!metadata.homepage || !/^https:\/\//.test(metadata.homepage)) {
  gaps.push("Set the documentation homepage URL.");
}
if (metadata.license !== "AGPL-3.0-only") {
  gaps.push(
    "A license change requires a separate rights review; this candidate retains AGPL-3.0-only.",
  );
}
if (gaps.length) {
  console.log(
    "Unpublished experimental source candidate. Before npm publication:\n" +
      gaps.map((gap) => `- ${gap}`).join("\n"),
  );
  if (!process.argv.includes("--status")) {
    process.exitCode = 1;
  }
} else {
  console.log("Package metadata checks passed. Complete docs/RELEASING.md before publishing.");
}
