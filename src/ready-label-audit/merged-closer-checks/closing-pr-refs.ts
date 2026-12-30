/**
 * The read of the pull requests that would close each issue, which both merged-closer checks ask.
 */
import { rows as hostRows } from "../../plugins/rows.ts";
import type { ClosingPrRef } from "../merged-closer-checks.types.ts";
import { trackerRepository } from "../tracker-walk/audit-scope.ts";
import { ghRun, readRefusing } from "../tracker-walk/page-walk.ts";

/**
 * The pull requests that would close each issue, read in one request. An empty list makes no call, since an empty alias list is not valid GraphQL.
 * It throws on any failure, since an empty map would read as no row being already merged.
 * @param issueNumbers the issues to ask about
 */
export function fetchClosingPrRefs(issueNumbers: number[]): Map<number, ClosingPrRef[]> {
  return readRefusing(() => hostRows().closingReferencesOf({ repo: trackerRepository(), numbers: issueNumbers, run: ghRun() }),
    "could not resolve closing PR references -- refusing to guess.").references;
}
