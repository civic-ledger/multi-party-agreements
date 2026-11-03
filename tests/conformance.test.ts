// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createSession, decide, apply, project } from "../src/index.ts";
import type { SessionConfig, Command, Event, Session } from "../src/index.ts";

test("protocol-v1 language-neutral fixture matches accepted commands and trusted replay", async () => {
  const fixture = JSON.parse(
    await readFile(new URL("./fixtures/protocol-v1.json", import.meta.url), "utf8"),
  ) as {
    fixtureVersion: number;
    protocolVersion: number;
    config: SessionConfig;
    commands: Command[];
    events: Event[];
    expectedState: Session;
  };
  assert.equal(fixture.fixtureVersion, 1);
  assert.equal(fixture.protocolVersion, 1);
  let state = createSession(fixture.config);
  const accepted: Event[] = [];
  for (const command of fixture.commands) {
    for (const event of decide(state, command)) {
      accepted.push(event);
      state = apply(state, event);
    }
  }
  assert.deepEqual(accepted, fixture.events);
  assert.deepEqual(state, fixture.expectedState);
  assert.deepEqual(project(fixture.config, fixture.events), fixture.expectedState);
  assert.equal(state.stage, "OPTION_SELECTED");
  assert.equal(state.confirmations.length, 2);
  assert.equal(state.contributions.length, 2);
});
