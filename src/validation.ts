// SPDX-License-Identifier: AGPL-3.0-only
import type { Option, Session, Synthesis } from "./types.ts";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function exact(value: Record<string, unknown>, keys: string[]) {
  return (
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
  );
}
export function validText(value: unknown, minimum = 1, maximum = 3000): value is string {
  return typeof value === "string" && value.trim().length >= minimum && value.length <= maximum;
}
export function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value);
}
function sources(value: unknown, known: Set<string>, minimum = 0): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= minimum &&
    value.length <= 512 &&
    value.every((id) => typeof id === "string" && known.has(id)) &&
    new Set(value).size === value.length
  );
}
function items(
  value: unknown,
  known: Set<string>,
  minimum = 0,
): value is { text: string; sourceIds: string[] }[] {
  return (
    Array.isArray(value) &&
    value.length >= minimum &&
    value.length <= 512 &&
    value.every(
      (item) =>
        record(item) &&
        exact(item, ["text", "sourceIds"]) &&
        validText(item.text) &&
        sources(item.sourceIds, known, 1),
    )
  );
}

/** Validate structure, stable source references, and explicit unresolved concerns. */
export function validateOptions(value: unknown, session: Session): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4) {
    return ["OPTIONS_INVALID"];
  }
  const known = new Set(session.contributions.map((c) => c.id));
  const resolutionCategories = new Set(
    session.config.categories.filter((c) => c.requiresResolution).map((c) => c.id),
  );
  const requiresResolution = session.contributions.filter((c) =>
    resolutionCategories.has(c.categoryId),
  );
  const ids = new Set<string>();
  for (const candidate of value) {
    if (
      !record(candidate) ||
      !exact(candidate, [
        "id",
        "title",
        "description",
        "conditions",
        "addressedSourceIds",
        "unresolvedSourceIds",
      ]) ||
      !validId(candidate.id) ||
      ids.has(candidate.id) ||
      !validText(candidate.title, 1, 180) ||
      !validText(candidate.description) ||
      !items(candidate.conditions, known, 1) ||
      candidate.conditions.length > 8 ||
      !sources(candidate.addressedSourceIds, known) ||
      !sources(candidate.unresolvedSourceIds, known)
    ) {
      return ["OPTIONS_INVALID"];
    }
    const option = candidate as unknown as Option;
    ids.add(option.id);
    const addressed = new Set(option.addressedSourceIds);
    const unresolved = new Set(option.unresolvedSourceIds);
    if (option.addressedSourceIds.some((id) => unresolved.has(id))) {
      return ["OPTION_RESOLUTION_CONFLICT"];
    }
    if (requiresResolution.some((c) => !addressed.has(c.id) && !unresolved.has(c.id))) {
      return ["OPTION_CONCERN_OMITTED"];
    }
    const conditionSources = new Set(option.conditions.flatMap((condition) => condition.sourceIds));
    if (option.addressedSourceIds.some((id) => !conditionSources.has(id))) {
      return ["OPTION_CONDITION_UNTRACED"];
    }
  }
  return [];
}

export function validateSynthesis(value: unknown, session: Session): string[] {
  const known = new Set(session.contributions.map((c) => c.id));
  if (
    !record(value) ||
    !exact(value, ["id", "summary", "tensions", "options", "provenance"]) ||
    !validId(value.id) ||
    !items(value.summary, known, 1) ||
    !items(value.tensions, known) ||
    !record(value.provenance) ||
    !exact(value.provenance, ["method", "provider", "model", "templateVersion"]) ||
    !["MANUAL", "MODEL"].includes(String(value.provenance.method)) ||
    !validText(value.provenance.provider, 1, 200) ||
    !validText(value.provenance.model, 1, 200) ||
    !validText(value.provenance.templateVersion, 1, 200)
  ) {
    return ["SYNTHESIS_INVALID"];
  }
  const synthesis = value as unknown as Synthesis;
  const covered = new Set(synthesis.summary.flatMap((item) => item.sourceIds));
  if (session.contributions.some((c) => !covered.has(c.id))) {
    return ["SYNTHESIS_CONTRIBUTION_OMITTED"];
  }
  return validateOptions(synthesis.options, session);
}
