// SPDX-License-Identifier: AGPL-3.0-only
import type { Stage } from "./policy.ts";

export type Permission = "CONTRIBUTE" | "SYNTHESIZE" | "CONFIRM" | "SELECT" | "CLOSE" | "REOPEN";
export type Participant = {
  id: string;
  kind: "HUMAN" | "SOFTWARE";
  role: string;
  permissions: Permission[];
};
export type Category = {
  id: string;
  required: boolean;
  requiresResolution: boolean;
  minimumLength: number;
};
export type SessionConfig = {
  id: string;
  issue: { title: string; description: string };
  participants: Participant[];
  categories: Category[];
  requiredContributorIds: string[];
  requiredConfirmerIds: string[];
};
export type Contribution = { id: string; participantId: string; categoryId: string; text: string };
export type SummaryItem = { text: string; sourceIds: string[] };
export type Option = {
  id: string;
  title: string;
  description: string;
  conditions: SummaryItem[];
  addressedSourceIds: string[];
  unresolvedSourceIds: string[];
};
export type Synthesis = {
  id: string;
  summary: SummaryItem[];
  tensions: SummaryItem[];
  options: Option[];
  provenance: {
    method: "MANUAL" | "MODEL";
    provider: string;
    model: string;
    templateVersion: string;
  };
};
export type ConfirmationDecision = "CONFIRM" | "MODIFY" | "ABSTAIN" | "DISSENT";
export type Confirmation = {
  participantId: string;
  synthesisId: string;
  decision: ConfirmationDecision;
  detail: string;
};
export type Session = {
  protocolVersion: 1;
  config: SessionConfig;
  version: number;
  stage: Stage;
  contributions: Contribution[];
  syntheses: Synthesis[];
  synthesisId: string | null;
  confirmations: Confirmation[];
  outcome: {
    kind: "SELECTED" | "NO_AGREEMENT" | "CANCELLED";
    optionId: string | null;
    reason: string;
    actorId: string;
  } | null;
  appliedCommandIds: string[];
};
type Envelope = { id: string; actorId: string; expectedVersion: number; at: string };
export type Command = Envelope &
  (
    | { type: "CONTRIBUTE"; contribution: Contribution }
    | { type: "SYNTHESIZE"; synthesis: Synthesis }
    | { type: "CONFIRM"; synthesisId: string; decision: ConfirmationDecision; detail: string }
    | { type: "SELECT"; synthesisId: string; optionId: string }
    | { type: "CLOSE"; reason: string }
    | { type: "CANCEL"; reason: string }
    | { type: "REOPEN"; reason: string }
  );
/** Only persist events returned by decide; never accept these from participants. */
export type Event = { protocolVersion: 1; sessionId: string; version: number; command: Command };
/** An optional host veto, applied after protocol permissions and confirmation gates. */
export type SelectionPolicy = (
  session: Readonly<Session>,
  actor: Readonly<Participant>,
  option: Readonly<Option>,
) => string | null;
