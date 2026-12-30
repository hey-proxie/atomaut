/**
 * Which declared tracker a key names, and the refusal when it names none.
 */

import { homeProjectDeclaration,PROJECT_DECLARATION_PATH } from "../../../project/project-config.ts";
import { trackerSpelling } from "../../claim-writes/claim-release-and-decline/row-read.ts";
import type { TrackerDeclaration } from "../../index.types.ts";
import type { TrackerLookup } from "./tracker-lookup.types.ts";

/**
 * The tracker a key names, or a refusal that lists what is declared: never a fallback to the first, which is how a row number in the wrong repository would be read as the right one without an error.
 * @param key the tracker key the command named
 * @param declaration the project's declaration; defaults to this checkout's
 * @param declaration.tracker the trackers the project declares
 * @returns the tracker, or the refusal
 */
export function trackerFor(key: string, declaration: TrackerDeclaration = homeProjectDeclaration()): TrackerLookup {
  const found = declaration.tracker.find((tracker) => tracker.key === key);
  if (found) return { ok: true, tracker: found };
  const declared = declaration.tracker.map((tracker) => (tracker.key === "" ? "the empty key" : `\`${tracker.key}\``)).join(", ");
  return { ok: false, reason: `no tracker with key \`${key}\` is declared in ${PROJECT_DECLARATION_PATH} (declared: ${declared}); `
    + "nothing is defaulted to another tracker's row of the same number" + undeclaredKeyHint(key, declaration) };
}

/**
 * A key that is not declared but is a declared repository's `owner/repo`, name or owner means a caller who knows the repository and not the key. An exact `owner/repo` names one tracker and is the only thing named; otherwise every tracker whose name or owner matches is listed and none is picked, because an owner can own two declared repositories.
 * @param key the key the caller gave
 * @param declaration the project's declaration
 * @param declaration.tracker the trackers the project declares
 * @returns "; …", or "" when no declared repository matches the key
 */
export function undeclaredKeyHint(key: string, declaration: TrackerDeclaration): string {
  const exact = declaration.tracker.filter((tracker) => tracker.repo === key);
  const matches = exact.length > 0 ? exact : declaration.tracker.filter((tracker) => {
    const [owner, name] = tracker.repo.split("/", 2);
    return key === owner || key === name;
  });
  if (matches.length === 0) return "";
  return `; \`${key}\` names a declared repository: ${matches.map((tracker) => trackerSpelling(tracker)).join(", and ")}`;
}
