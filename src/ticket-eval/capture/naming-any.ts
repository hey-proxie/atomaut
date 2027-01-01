/** What a builder's text must not name: the held-out pull requests by their address, and the later commits by their sha. */
import type { HeldOut, HeldOutName } from "./case.types.ts";

/**
 * One pattern for each held-out name. An address is not matched inside a longer one, such as pull request 7 inside 70. PURE.
 * @param heldOut the held-out pull requests and later commits
 * @param heldOut.pulls the held-out pull requests
 * @param heldOut.laterFixes the later commits
 */
export function namingAny({ pulls, laterFixes }: Pick<HeldOut, "pulls" | "laterFixes">): HeldOutName[] {
  const names = [...pulls.map(({ url }) => url), ...laterFixes.map(({ sha }) => sha)];
  return names.map((name) => ({ name, pattern: new RegExp(`${RegExp.escape(name)}(?![0-9])`, "g") }));
}
