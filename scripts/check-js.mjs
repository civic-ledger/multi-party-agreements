// SPDX-License-Identifier: AGPL-3.0-only
import { readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
async function check(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await check(path);
    } else if (/\.(?:mjs|js)$/.test(entry.name)) {
      const result = spawnSync(process.execPath, ["--check", path], { stdio: "inherit" });
      if (result.status !== 0) {
        process.exit(result.status || 1);
      }
    }
  }
}
for (const directory of ["web", "scripts", "tests"]) {
  await check(join(root, directory));
}
console.log("JavaScript syntax checks passed.");
