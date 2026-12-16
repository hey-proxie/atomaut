/**
 * THE BASE RULE `pr:open` AND `ticket:review-local` SHARE (A11-440), so the review is of the diff `pr:open` checks. It lives outside `pr-open.ts`, and imports nothing, so that ticket mode does not
 * load `pr-open.ts` and the row mode it imports (HEY-131).
 *
 * @module
 */

/** The `git` arguments that read the branch `origin/HEAD` names. */
export const ORIGIN_HEAD_ARGS: string[] = ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"];

/**
 * THE RULE, PURE, shared with `ticket:review-local`, which must review the diff `pr:open` will check (A11-440): `named`, the branch `--base` names, else what `origin/HEAD` reads (`originHead`, null when it
 * could not be read), else `origin/main`.
 */
export function baseFrom(named: string | null, originHead: string | null): string {
  if (named !== null) return `origin/${named}`;
  const head = originHead?.trim() ?? "";
  return /^origin\/[^\s]+$/.test(head) ? head : "origin/main";
}
