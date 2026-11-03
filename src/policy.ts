// SPDX-License-Identifier: AGPL-3.0-only
/** These gates were extracted from Civic Ledger's E/C/S deliberation. */
export type Stage =
  | "COLLECTING"
  | "AWAITING_CONFIRMATION"
  | "OPTIONS_READY"
  | "OPTION_SELECTED"
  | "CLOSED"
  | "CANCELLED";

export function collectionAllowed(stage: string) {
  return stage === "COLLECTING";
}

export function synthesisAllowed(
  stage: string,
  hasSynthesis: boolean,
  hasModificationRequest: boolean,
) {
  if (stage === "COLLECTING") {
    return true;
  }
  return hasSynthesis && hasModificationRequest && confirmationAllowed(stage);
}

export function confirmationAllowed(stage: string) {
  return stage === "AWAITING_CONFIRMATION" || stage === "OPTIONS_READY";
}

export function contributionReadiness(
  requiredParticipantIds: readonly string[],
  submittedParticipantIds: readonly string[],
) {
  const submitted = new Set(submittedParticipantIds);
  const missingParticipantIds = [...new Set(requiredParticipantIds)].filter(
    (id) => !submitted.has(id),
  );
  return {
    complete: requiredParticipantIds.length > 0 && missingParticipantIds.length === 0,
    missingParticipantIds,
  };
}

export function confirmationsReady(
  requiredParticipantIds: readonly string[],
  confirmations: readonly { participantId: string; decision: string }[],
) {
  return (
    requiredParticipantIds.length > 0 &&
    requiredParticipantIds.every((id) =>
      confirmations.some((row) => row.participantId === id && row.decision === "CONFIRM"),
    )
  );
}

export function textFieldsValid(values: readonly unknown[], minimum = 10, maximum = 2000) {
  return values.every(
    (value) =>
      typeof value === "string" && value.trim().length >= minimum && value.trim().length <= maximum,
  );
}
