// @ts-check

import { readFileSync } from "node:fs";
import { projectPath } from "../project/project-config.ts";
import { LANES_FILE_PATH } from "../project/project-vocabulary.ts";
import { rows } from "../plugins/rows.ts";

/**
 * `reviewOnly` marks a lane that protects REVIEW, not AUTHORSHIP: a Region that touches only this lane is anybody's row, and the owner's own login is the one that may not author the PR.
 */
export type Lane = {lane: string, owner: string, branchPrefixes: string[], paths: string[], why: string, except?: string[], exceptWhy?: string, reviewOnly?: boolean};

/**
 * The managers App's login in the three spellings a reader meets: `a11ign-managers[bot]` (REST), `a11ign-managers` (a GraphQL `Bot` author) and `app/a11ign-managers` (`gh pr list`). The login alone never names which of ceo, product-manager and orchestrator acted: a reader that must know takes the seat from the body's `decided-by` marker, and one that cannot takes the App as ceo's.
 */
export const MANAGERS_APP_LOGINS: readonly string[] = Object.freeze(["a11ign-managers[bot]", "a11ign-managers", "app/a11ign-managers"]);

/**
 * A lane's role-name owner, spelled as the GitHub login that authors that role's pull requests. The lane file names the ROLE and never the account, so the mapping lives here, and `work-gate.ts` and `codeowners-lane-sync.test.ts` each keep their own copy. One App serves ceo, product-manager and orchestrator, so the bot cannot tell them apart, and they share `a11ign-ai-leads`.
 */
export const ROLE_LOGIN: Readonly<Record<string, readonly string[]>> = Object.freeze({
  ceo: Object.freeze(["a11ign-ai-leads", ...MANAGERS_APP_LOGINS]),
});

/**
 * Every role `host.json` may declare as `github-apps` (`GITHUB_ROLES`), and whether its bot login owns a review-only lane's role through `ROLE_LOGIN`. A new App role must be listed here, so it cannot be one nobody decided about. A reviewer App only reviews: it authors no pull request, so it owns no review-only lane.
 */
export const APP_ROLE_LANE_OWNER: Readonly<Record<string, string | null>> = Object.freeze({
  scheduler: null,
  workers: null,
  managers: "ceo",
  reviewer: null,
});

/**
 * The paths among `files` that sit in a review-only lane and outside its `except` -- what a pull request must touch for `laneAuthorshipRefusal` to have anything to say, so a caller can ask it BEFORE it spends a call on the author.
 * @param files the paths a pull request changes
 * @param lanes the lanes file's contents, or null when the project has none
 */
export function reviewOnlyPathsIn(files: readonly string[], lanes: { lanes: Lane[]; } | null) {
  const owned = (lanes?.lanes ?? []).filter((lane) => lane.reviewOnly === true);
  return files.filter((f) => owned.some((lane) => inLane(f, lane.paths) && !inLane(f, lane.except ?? [])));
}

/**
 * Does this changed path fall under one of the lane's prefixes?
 *
 * Prefix matching on a directory boundary, so `.github/workflows-notes/x` does not match `.github/workflows/`. It is duplicated from `owned-path-signoff.ts`'s `isOwned` on purpose: importing one into the other would make a change to either owner's rule reach the other's check.
 *
 * @param changed the changed path
 * @param paths the lane's prefixes or bare file paths
 */
export function inLane(changed: string, paths: string[]) {
  return paths.some((prefix) => (prefix.endsWith("/")
    ? changed.startsWith(prefix)
    : changed === prefix || changed.startsWith(`${prefix}/`)));
}

/**
 * The authorship refusal for one PR, with the file list read only when the author is a lane owner's login, so every other PR pays nothing. The list is paged, since a partial one could miss the path that mattered, and a list that cannot be read answers `cannot-ask`, never clear, so `arm-pr` and `auto-arm-sweep` cannot arm what the other refuses.
 *
 * @param args the pull request and how to ask about it
 * @param args.number the pull request's number
 * @param args.repo the repository it is in
 * @param args.author the login that opened it, or null when unknown
 * @param args.run the caller's own `gh` runner
 * @param args.lanes the lanes file's contents, by default the project's own
 */
export function authorshipVerdict({ number, repo, author, run, lanes = loadLanes() }: {
        number: string; repo: string; author: string | null | undefined; run: (ghArgs: string[]) => string;
        lanes?: { lanes: Lane[]; } | null;
    }): { kind: "clear"; } | { kind: "refused" | "cannot-ask"; why: string; } {
  if (!ownsReviewOnlyLane(author, lanes)) return { kind: "clear" };
  return readAuthorshipVerdict({ number, repo, author, run, lanes });
}

function readAuthorshipVerdict({ number, repo, author, run, lanes }: { number: string; repo: string; author: string | null | undefined; run: (ghArgs: string[]) => string; lanes: { lanes: Lane[]; } | null }): ReturnType<typeof authorshipVerdict> {
  try {
    const why = laneAuthorshipRefusal({ author, files: rows().pullFilenamesOf({ repo, number, run }), lanes });
    return why === null ? { kind: "clear" } : { kind: "refused", why };
  } catch (cause) {
    return { kind: "cannot-ask", why: `could not read #${number}'s changed files: ${(cause as Error).message}` };
  }
}

/**
 * Is this login the owner of a review-only lane -- the only population `laneAuthorshipRefusal` can refuse, so a caller asks it BEFORE paying for a file list. An `app:<role>` author is the ledger's spelling of an App the wrapper routed a call as, for a caller that could not read the login, and it owns the lane its role's App is declared to.
 *
 * @param author the login that opened the PR, or `app:<role>`, or null
 * @param lanes the lanes file's contents, or null when the project has none
 */
export function ownsReviewOnlyLane(author: string | null | undefined, lanes: { lanes: Lane[]; } | null) {
  const role = author?.startsWith("app:") ? author.slice("app:".length) : null;
  const roleOwner = role !== null && Object.hasOwn(APP_ROLE_LANE_OWNER, role) ? APP_ROLE_LANE_OWNER[role] : null;
  return Boolean(author) && Boolean(lanes?.lanes.some(
    (lane) => lane.reviewOnly === true && (ROLE_LOGIN[lane.owner]?.includes(author as string) || roleOwner === lane.owner)));
}

/**
 * The owner of a review-only lane does not author a pull request into it, and this is a refusal rather than a reminder because that practice was breached four times in a day. Nothing here reads a PR body, a label or a flag, so no override can reach it: a mechanism the gated account could skip would be decorative for that account. A project with no lanes file, as an outside contributor's checkout has none, has no lane to refuse for.
 *
 * @param args the pull request
 * @param args.author the login that opened it
 * @param args.files the paths it changes
 * @param args.lanes the lanes file's contents, or null when the project has none
 * @returns the refusal, naming the row and the ruling, or null when the PR may proceed
 */
export function laneAuthorshipRefusal({ author, files, lanes }: { author: string | null | undefined; files: readonly string[]; lanes: { lanes: Lane[]; } | null; }): string | null {
  if (!author || !lanes) return null;
  for (const lane of lanes.lanes) {
    const touched = ownsReviewOnlyLane(author, { lanes: [lane] }) ? pathsTouchingLane(files, lane) : [];
    if (touched.length > 0) return laneRefusalText(author, lane, touched);
  }
  return null;
}

function pathsTouchingLane(files: readonly string[], lane: Lane) {
  return files.filter((f) => inLane(f, lane.paths) && !inLane(f, lane.except ?? []));
}

function laneRefusalText(author: string, lane: Lane, touched: string[]): string {
  return `\`${author}\` is \`${lane.owner}\`'s login, and the \`${lane.lane}\` lane is review-only: #1756 Ruling item 7 `
    + `says \`${lane.owner}\` does not author a pull request touching it, and #3254 made that a refusal. `
    + `It touches ${touched.slice(0, 3).join(", ")}${touched.length > 3 ? ` and ${touched.length - 3} more` : ""}. `
    + "There is no override and no `Lane-exception:` form: the row is open to any engineer, so an engineer builds this change. "
    + "A pipeline PR that must land while no engineer can author it needs the chairman's logged admin edit.";
}

/**
 * The lanes, read from the file `ceo` owns. The data stays even though no CI check refuses on it: `row-file.ts` and `row-claim/runner-rule.ts` read the same file, so a lane is still a recorded fact about who owns a path.
 * It is READ, NEVER INLINED: a copy would be a second spelling of the ruling, and the two would drift. A file that is absent or malformed answers null, never "nothing has a lane": a check that answers clear because it could not find its own rules is worse than no check.
 *
 * @param path the lanes file, by default the project's own
 */
export function loadLanes(path = projectPath(LANES_FILE_PATH)): { lanes: Lane[]; } | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return wellFormedLanes(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function wellFormedLanes(parsed: { lanes?: Lane[] } | null | undefined): boolean {
  if (!Array.isArray(parsed?.lanes) || parsed.lanes.length === 0) return false;
  return parsed.lanes.every((lane: Lane) =>
    typeof lane?.lane === "string" && typeof lane?.owner === "string"
    && Array.isArray(lane?.branchPrefixes) && Array.isArray(lane?.paths));
}
