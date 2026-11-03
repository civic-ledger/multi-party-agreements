// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir, copyFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { sourceFiles, allowedPackageFile } from "../scripts/release-files.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
function run(args, cwd) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
  return result.stdout;
}
function npm(args, cwd) {
  if (process.env.npm_execpath) {
    return run([process.env.npm_execpath, ...args], cwd);
  }
  const result = spawnSync("npm", args, { cwd, encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
  return result.stdout;
}

test("packed module installs and typechecks in an unrelated consumer without runtime dependencies", async (t) => {
  const temporary = await mkdtemp(join(tmpdir(), "deliberation-package-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const source = join(temporary, "source"),
    consumer = join(temporary, "consumer");
  for (const path of await sourceFiles(root)) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await copyFile(join(root, path), join(source, path));
  }
  // These are synthetic canaries. Never copy the developer's actual .env or .data.
  for (const path of [
    ".env",
    ".data/participant.json",
    "web/.env",
    "web/backup.key",
    "src/private.pem",
    "outputs/private.json",
  ]) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(join(source, path), "RELEASE_PRIVATE_CANARY");
  }
  const [packed] = JSON.parse(
    npm(["pack", "--ignore-scripts", "--json", "--pack-destination", temporary], source),
  );
  const files = packed.files.map((item) => item.path);
  for (const path of files) {
    assert.ok(allowedPackageFile(path), `Unexpected packed file: ${path}`);
  }
  for (const required of [
    "LICENSE",
    "NOTICE",
    "src/index.ts",
    "dist/index.js",
    "dist/index.d.ts",
    "web/server.mjs",
    ".env.example",
  ]) {
    assert.ok(files.includes(required), `Missing ${required}`);
  }
  await mkdir(consumer);
  await writeFile(
    join(consumer, "package.json"),
    JSON.stringify({ name: "independent-consumer", private: true, type: "module" }),
  );
  npm(
    [
      "install",
      "--ignore-scripts",
      "--omit=dev",
      "--no-audit",
      "--no-fund",
      join(temporary, packed.filename),
    ],
    consumer,
  );
  const metadata = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const moduleRoot = join(consumer, "node_modules", ...metadata.name.split("/"));
  const installed = JSON.parse(await readFile(join(moduleRoot, "package.json"), "utf8"));
  assert.equal(Object.keys(installed.dependencies || {}).length, 0);
  assert.ok(
    (await readFile(join(moduleRoot, "LICENSE"), "utf8")).includes(
      "13. Remote Network Interaction",
    ),
  );
  const imports =
    `import { createSession, decide, apply, project, validateSynthesis, proposeAgreement, type SessionConfig } from ${JSON.stringify(metadata.name)};\n` +
    `import { manualProvider } from ${JSON.stringify(metadata.name + "/providers")};\n` +
    `import { acceptAgreement } from ${JSON.stringify(metadata.name + "/agreements")};\n` +
    `import { createCoordination } from ${JSON.stringify(metadata.name + "/donor-coordination")};\n`;
  await writeFile(
    join(consumer, "consumer.ts"),
    imports +
      `const config: SessionConfig = { id: "external", issue: {title: "Choose an approach", description: "An independent consumer of the package."}, participants: ["a", "b"].map(id => ({id, kind: "HUMAN", role: "participant", permissions: ["CONTRIBUTE", "CONFIRM"]})), categories: [{id: "concern", required: true, requiresResolution: true, minimumLength: 10}], requiredContributorIds: ["a", "b"], requiredConfirmerIds: ["a", "b"] };\nconst session = createSession(config);\nif (session.version !== 0) throw new Error("Consumer failed");\nvoid [decide, apply, project, validateSynthesis, proposeAgreement, manualProvider, acceptAgreement, createCoordination];\n`,
  );
  const compiler = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  run(
    [
      compiler,
      "--target",
      "ES2022",
      "--module",
      "NodeNext",
      "--moduleResolution",
      "NodeNext",
      "--strict",
      "--skipLibCheck",
      "--outDir",
      "built",
      "consumer.ts",
    ],
    consumer,
  );
  run(["built/consumer.js"], consumer);
  // Start the installed reference app by absolute URL, with no source checkout available.
  const runtime = `import { pathToFileURL } from "node:url";\nconst { createAppServer } = await import(pathToFileURL(${JSON.stringify(join(moduleRoot, "web/server.mjs"))}));\nconst server = createAppServer();\nawait new Promise(resolve => server.listen(0, "127.0.0.1", resolve));\ntry { const base = "http://127.0.0.1:" + server.address().port; for (const path of ["/", "/coordination.html", "/core/index.js"]) { const response = await fetch(base + path); if (!response.ok) throw new Error("Packed app missing " + path); } } finally { await new Promise(resolve => server.close(resolve)); }\n`;
  await writeFile(join(consumer, "runtime.mjs"), runtime);
  run(["runtime.mjs"], consumer);
});

test("source export excludes live data and carries its own lockfile, CI, tests and checksums", async (t) => {
  const temporary = await mkdtemp(join(tmpdir(), "deliberation-source-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const destination = join(temporary, "source");
  run([join(root, "scripts/export-source.mjs"), destination], root);
  const manifest = JSON.parse(await readFile(join(destination, "SOURCE_MANIFEST.json"), "utf8"));
  assert.equal(manifest.publication, "unpublished-source-candidate");
  for (const expected of [
    "eslint.config.mjs",
    ".prettierrc.json",
    ".prettierignore",
    ".editorconfig",
    "package-lock.json",
    "tests/browser/coordination.mjs",
    ".github/workflows/ci.yml",
    "LICENSE",
    "NOTICE",
  ]) {
    assert.ok(manifest.files.some((file) => file.path === expected));
  }
  assert.ok(!manifest.files.some((file) => file.path.startsWith(".data/") || file.path === ".env"));
  const { createHash } = await import("node:crypto");
  for (const file of manifest.files) {
    assert.equal(
      createHash("sha256")
        .update(await readFile(join(destination, file.path)))
        .digest("hex"),
      file.sha256,
    );
  }
  assert.ok((await readdir(destination)).includes("src"));
});
