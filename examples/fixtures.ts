// SPDX-License-Identifier: AGPL-3.0-only
import { ecsCategories } from "../src/index.ts";
import type { SessionConfig } from "../src/index.ts";

export function exampleConfig(
  domain: "architecture" | "community" = "architecture",
): SessionConfig {
  return {
    id: `example-${domain}`,
    issue:
      domain === "architecture"
        ? {
            title: "Choose a background job architecture",
            description: "Compare a managed queue with an in-process worker for the next release.",
          }
        : {
            title: "Plan a shared neighborhood garden",
            description:
              "Agree how volunteers can share maintenance without excluding people with limited free time.",
          },
    participants: ["alex", "sam"].map((id) => ({
      id,
      kind: "HUMAN",
      role: "participant",
      permissions: ["CONTRIBUTE", "SYNTHESIZE", "CONFIRM", "SELECT", "CLOSE", "REOPEN"],
    })),
    categories:
      domain === "architecture"
        ? [
            { id: "benefit", required: true, requiresResolution: false, minimumLength: 10 },
            { id: "constraint", required: true, requiresResolution: true, minimumLength: 10 },
          ]
        : ecsCategories,
    requiredContributorIds: ["alex", "sam"],
    requiredConfirmerIds: ["alex", "sam"],
  };
}
