// SPDX-License-Identifier: AGPL-3.0-only
import { validId, validText } from "./validation.ts";

/** Agreement acceptance is distinct from confirming a synthesis or selecting an option. */
export type Agreement = {
  id: string;
  revision: number;
  terms: string;
  references: { id: string; revision: number }[];
  requiredPartyIds: string[];
  acceptances: { partyId: string; revision: number; at: string }[];
  status: "AWAITING_ACCEPTANCE" | "ACTIVE" | "NEEDS_RECONFIRMATION";
};
export function proposeAgreement(input: Omit<Agreement, "acceptances" | "status">): Agreement {
  if (
    !validId(input.id) ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 1 ||
    !validText(input.terms, 10, 8000) ||
    input.requiredPartyIds.length < 2 ||
    new Set(input.requiredPartyIds).size !== input.requiredPartyIds.length ||
    !input.requiredPartyIds.every(validId) ||
    new Set(input.references.map((ref) => ref.id)).size !== input.references.length ||
    !input.references.every(
      (ref) => validId(ref.id) && Number.isSafeInteger(ref.revision) && ref.revision >= 1,
    )
  ) {
    throw new Error("AGREEMENT_INVALID");
  }
  return {
    ...(JSON.parse(JSON.stringify(input)) as typeof input),
    acceptances: [],
    status: "AWAITING_ACCEPTANCE",
  };
}
export function acceptAgreement(
  agreement: Agreement,
  partyId: string,
  revision: number,
  at: string,
): Agreement {
  if (agreement.status === "NEEDS_RECONFIRMATION") {
    throw new Error("AGREEMENT_STALE");
  }
  if (revision !== agreement.revision) {
    throw new Error("AGREEMENT_REVISION_CONFLICT");
  }
  if (!agreement.requiredPartyIds.includes(partyId)) {
    throw new Error("AGREEMENT_PARTY_FORBIDDEN");
  }
  const next = JSON.parse(JSON.stringify(agreement)) as Agreement;
  next.acceptances = next.acceptances.filter((row) => row.partyId !== partyId);
  next.acceptances.push({ partyId, revision, at });
  next.status = next.requiredPartyIds.every((id) =>
    next.acceptances.some((row) => row.partyId === id && row.revision === revision),
  )
    ? "ACTIVE"
    : "AWAITING_ACCEPTANCE";
  return next;
}
export function invalidateAgreement(agreement: Agreement): Agreement {
  return {
    ...(JSON.parse(JSON.stringify(agreement)) as Agreement),
    revision: agreement.revision + 1,
    acceptances: [],
    status: "NEEDS_RECONFIRMATION",
  };
}
