/**
 * The repositories the project declares, one scope per key (HEY-91).
 *
 * @module
 */

import { REPO } from "../../project-identity.ts";
import { homeProjectDeclaration } from "../../project-config.ts";

// --- #2618 (child 3c of #69): EVERY REPOSITORY THE PROJECT DECLARES, NOT ONE

export type ScopeRepository = { repo: string };

export type Scope = { key: string, code: ScopeRepository | null, tracker: ScopeRepository | null };

/**
 * The code repository a KEY names in the project's declaration, or `null` for a key it does not declare -- which the caller
 * reads as "cannot tell", never as the primary's repository.
 */
export function codeRepositoryOf(key: string): string | null {
  return key === "" ? REPO : scopesOf([homeProjectDeclaration()]).find((scope) => scope.key === key)?.code?.repo ?? null;
}

/**
 * THE SCOPES OF A TICK: one per KEY across every declaration handed in, the primary project's (the empty key) FIRST.
 *
 * A scope pairs the code repository and the tracker that share a key, either of which may be absent (a layer repository
 * has code and no tracker of its own). Inside one scope a pull request or row number is unambiguous, which is why `decide`
 * is run PER SCOPE rather than over one merged list: every map in it is keyed by number, and PR 7 in two repositories
 * would be one entry. Names are made distinct at the OUTPUT (`subjectRef`, `reviewerSeat`), not by renumbering the input.
 *
 * A key declared twice REFUSES, naming it: `project-config.ts` refuses a duplicate within one declaration, and this is the
 * same rule across the host (ADR 0040, decision 2: the key is "unique across the host"), which no single declaration can see.
 */
export function scopesOf(declarations: readonly { tracker: readonly { key: string; repo: string; }[]; code: readonly { key: string; repo: string; }[]; }[]): Scope[] {
  const byKey: Map<string, Scope> = new Map();
  const declare = (key: string, part: "code" | "tracker", repo: string) => {
    const scope = byKey.get(key) ?? { key, code: null, tracker: null };
    if (scope[part] !== null) throw new Error(`key ${key === "" ? "(empty)" : `\`${key}\``} declares a ${part} repository twice (${scope[part].repo} and ${repo}); a key is unique across the host`);
    scope[part] = { repo };
    byKey.set(key, scope);
  };
  for (const declaration of declarations) {
    for (const entry of declaration.tracker) declare(entry.key, "tracker", entry.repo);
    for (const entry of declaration.code) declare(entry.key, "code", entry.repo);
  }
  return [...byKey.values()].sort((a, b) => Number(b.key === "") - Number(a.key === "") || a.key.localeCompare(b.key));
}
