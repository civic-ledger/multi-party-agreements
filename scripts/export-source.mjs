// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readFile, copyFile, writeFile, lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { sourceFiles, scanReleaseText } from "./release-files.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const destination = resolve(process.argv[2] || join(root, ".release", "source"));
if (destination === resolve(root) || relative(destination, root).startsWith("..") === false) {
  throw new Error("Choose a new destination, not the source directory or its parent.");
}
try {
  await lstat(destination);
  throw new Error("Source export destination already exists; choose a new empty path.");
} catch (error) {
  if (error.code !== "ENOENT") {
    throw error;
  }
}
const files = await sourceFiles(root);
await scanReleaseText(root, files);
for (const required of ["LICENSE", "NOTICE", "package-lock.json", ".github/workflows/ci.yml"]) {
  if (!files.includes(required)) {
    throw new Error(`Missing release source: ${required}`);
  }
}
const manifest = [];
for (const path of files) {
  const output = join(destination, path);
  await mkdir(dirname(output), { recursive: true });
  await copyFile(join(root, path), output);
  const bytes = await readFile(output);
  manifest.push({
    path,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
}
const metadata = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
await writeFile(
  join(destination, "SOURCE_MANIFEST.json"),
  JSON.stringify(
    {
      name: metadata.name,
      version: metadata.version,
      license: metadata.license,
      publication: "unpublished-source-candidate",
      files: manifest,
    },
    null,
    2,
  ) + "\n",
);
console.log(`Exported ${manifest.length} source files, with checksums, to ${destination}`);
