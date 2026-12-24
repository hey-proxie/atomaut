/**
 * The repositories the project declares, one scope per key (HEY-91).
 *
 * @module
 */

import { REPO } from "../../project/project-identity.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";

export type ScopeRepository = { repo: string };

export type Scope = { key: string, code: ScopeRepository | null, tracker: ScopeRepository | null };

/**
 * The code repository a KEY names in the project's declaration, or `null` for a key it does not declare -- which the caller
 * reads as "cannot tell", never as the primary's repository.
 * @param key the scope key; the empty key is the primary project
 */
export function codeRepositoryOf(key: string): string | null {
  return key === "" ? REPO : scopesOf([homeProjectDeclaration()]).find((scope) => scope.key === key)?.code?.repo ?? null;
}

/**
 * THE SCOPES OF A TICK: one per KEY across every declaration handed in, the primary project's (the empty key) FIRST.
 *
 * A scope pairs the code repository and the tracker that share a key, either of which may be absent (a layer repository
 * has code and no tracker of its own). `decide` is run PER SCOPE, not over one merged list, because every map in it is keyed by
 * number and PR 7 in two repositories would be one entry. Names are made distinct at the OUTPUT (`subjectRef`, `reviewerSeat`), not by renumbering the input.
 *
 * A key declared twice REFUSES, naming it: `project-config.ts` refuses a duplicate within one declaration, and this is the
 * same rule across the host (ADR 0040, decision 2: the key is "unique across the host"), which no single declaration can see.
 * @param declarations one declaration per project, each listing its tracker and code repositories by key
 */
export function scopesOf(declarations: readonly { tracker: readonly { key: string; repo: string; }[]; code: readonly { key: string; repo: string; }[]; }[]): Scope[] {
  const byKey: Map<string, Scope> = new Map();
  for (const declaration of declarations) {
    for (const entry of declaration.tracker) declarePart(byKey, "tracker", entry);
    for (const entry of declaration.code) declarePart(byKey, "code", entry);
  }
  return [...byKey.values()].sort((a, b) => Number(b.key === "") - Number(a.key === "") || a.key.localeCompare(b.key));
}

function declarePart(byKey: Map<string, Scope>, part: "code" | "tracker", { key, repo }: { key: string; repo: string; }): void {
  const scope = byKey.get(key) ?? { key, code: null, tracker: null };
  if (scope[part] !== null) throw new Error(`key ${key === "" ? "(empty)" : `\`${key}\``} declares a ${part} repository twice (${scope[part].repo} and ${repo}); a key is unique across the host`);
  scope[part] = { repo };
  byKey.set(key, scope);
}
