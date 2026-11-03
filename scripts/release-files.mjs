// SPDX-License-Identifier: AGPL-3.0-only
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const exact = new Set([
  "eslint.config.mjs",
  ".prettierrc.json",
  ".prettierignore",
  ".editorconfig",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "tsconfig.check.json",
  ".gitignore",
  ".gitattributes",
  ".node-version",
  ".env.example",
  "README.md",
  "LICENSE",
  "NOTICE",
  "CHANGELOG.md",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "CODE_OF_CONDUCT.md",
]);
const extensions = {
  src: /\.ts$/,
  dist: /\.(?:js|d\.ts)$/,
  web: /\.(?:js|mjs|html|css)$/,
  examples: /\.ts$/,
  tests: /\.(?:ts|mjs|json)$/,
  scripts: /\.mjs$/,
  docs: /\.md$/,
  ".github": /\.(?:yml|yaml|md)$/,
};
const forbidden =
  /(?:^|\/)(?:node_modules|\.data|\.git|outputs?|coverage|\.release)(?:\/|$)|(?:^|\/)\.env(?:$|[./])|\.(?:pem|key|p12|pfx|sqlite|db|tgz|zip)$/i;
export function allowedSourceFile(path) {
  if (path === ".env.example") {
    return true;
  }
  if (forbidden.test(path)) {
    return false;
  }
  if (exact.has(path)) {
    return true;
  }
  const directory = path.split("/")[0];
  return (
    Boolean(extensions[directory]?.test(path)) &&
    !path
      .split("/")
      .slice(1)
      .some((part) => part.startsWith("."))
  );
}
export function allowedPackageFile(path) {
  if (path === "tests/fixtures/protocol-v1.json") {
    return true;
  }
  if (
    path === "package-lock.json" ||
    path === "tsconfig.check.json" ||
    path.startsWith("tests/") ||
    path.startsWith("scripts/") ||
    path.startsWith(".github/")
  ) {
    return false;
  }
  return (
    allowedSourceFile(path) && ![".gitignore", ".gitattributes", ".node-version"].includes(path)
  );
}
export async function sourceFiles(root) {
  const result = [];
  async function walk(directory, prefix = "") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (!prefix && !exact.has(entry.name) && !Object.hasOwn(extensions, entry.name)) {
        continue;
      }
      if (entry.isSymbolicLink()) {
        throw new Error(`Release source must not include symlinks: ${path}`);
      }
      if (entry.isDirectory()) {
        if (!forbidden.test(path + "/")) {
          await walk(join(directory, entry.name), path + "/");
        }
      } else if (allowedSourceFile(path)) {
        result.push(path);
      }
    }
  }
  await walk(root);
  return result.sort();
}
export async function scanReleaseText(root, files) {
  for (const path of files) {
    const content = await readFile(join(root, path), "utf8");
    // A small, deliberately documented guard, not a substitute for human review.
    if (
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content) ||
      /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/.test(content) ||
      /(?:\/Users\/[^/\s]+\/|[A-Z]:\\Users\\)/.test(content)
    ) {
      throw new Error(`Review sensitive content before release: ${path}`);
    }
  }
}
