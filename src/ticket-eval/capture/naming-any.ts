/** What a builder's text must not name: the held-out pull requests by their address or number, and the later commits by their sha, whole or short. */
import type { HeldOut, HeldOutName, PullRecord } from "./case.types.ts";

/** As short as git writes a commit's sha. */
const SHORT_SHA = 7;

/**
 * The patterns of each held-out name. A number is not matched inside a longer one, such as pull request 7 inside 70. PURE.
 * @param heldOut the held-out pull requests and later commits
 * @param heldOut.pulls the held-out pull requests
 * @param heldOut.laterFixes the later commits
 */
export function namingAny({ pulls, laterFixes }: Pick<HeldOut, "pulls" | "laterFixes">): HeldOutName[] {
  return [...pulls.flatMap((pull) => pullNames(pull)), ...laterFixes.map(({ sha }) => commitName(sha))];
}

/** A pull request by its address `url`, as `repository` and `number` written together (`owner/name#7`), and as a bare `#7`. */
function pullNames({ url, repository, number }: PullRecord): HeldOutName[] {
  const named = (name: string, before = ""): HeldOutName => ({ name, pattern: new RegExp(`${before}${RegExp.escape(name)}(?![0-9])`, "g") });
  return [named(url), named(`${repository}#${number}`), named(`#${number}`, String.raw`(?<![\w/&])`)];
}

/** A commit by its `sha`, or any start of it from seven characters. */
function commitName(sha: string): HeldOutName {
  return { name: sha, pattern: new RegExp(`(?<![0-9a-f])${RegExp.escape(sha.slice(0, SHORT_SHA))}[0-9a-f]*`, "g") };
}
