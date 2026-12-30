/** The pull request that closed a row, read one row at a time and parsed, a response that cannot be parsed refused. */
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import type { ClosingPr, ParsedJson, RunOption } from "../claim-provenance.types.ts";
import { defaultReadRun } from "./read-runner.ts";

/**
 * One row's closing pull request, read one row at a time. The batched timeline narrows each row's history to a budget shared across the request and reports a totalCount within that window,
 * so a check can pass while history is missing; asking per row is the only shape whose bound is knowable.
 * A failed read throws, since null would report that no PR declared the row, the most serious verdict, on a network error.
 * @param number the row's issue number
 * @param deps the read's options, optional
 * @param deps.run the runner the read goes through
 */
export function fetchClosingPullRequest(number: number, { run = defaultReadRun }: RunOption = {}): ClosingPr | null {
  return closingPrFromResponse(closingTimelineText(number, run), number);
}

function closingTimelineText(number: number, run: RowsRun): string {
  try {
    return rows().closingTimelineTextOf({ repo: REPO, number, run });
  } catch (error) {
    throw new Error(`claim-provenance: could not read #${number}'s closing pull request -- refusing to `
      + `report it as undeclared on a failed read. ${(error as Error).message}`, { cause: error });
  }
}

/**
 * Pure: the closing PR out of fetchClosingPullRequest's response, or null when the closer was not a pull request. A response this cannot parse throws rather than reading as "nothing closed it".
 * createdAt is the one field whose absence would leave the finding, so it throws where the others default: a missing merged reads false and missing labels read [], and both fail closed into undeclared.
 * A defaulted createdAt would compare as earlier than the cutoff, reading as work and silently emptying the finding.
 * @param raw the response text, as the closing read returned it
 * @param number the row's issue number, for the errors
 */
export function closingPrFromResponse(raw: string, number: number): ClosingPr | null {
  const nodes = timelineNodesOf(parseClosingResponse(raw, number), number);
  const pr = nodes.map((n: ParsedJson) => n?.closer)
    .findLast((c: ParsedJson) => typeof c?.number === "number");
  if (!pr) return null;
  refuseWithoutCreatedAt(pr, number);
  return closingPrRecord(pr);
}

function parseClosingResponse(raw: string, number: number): ParsedJson {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`claim-provenance: #${number}'s closing-PR response was not JSON -- refusing to `
      + `guess. First 200 chars: ${raw.slice(0, 200)}`, { cause: error });
  }
}

function timelineNodesOf(parsed: ParsedJson, number: number): ParsedJson[] {
  const nodes = parsed?.data?.repository?.issue?.timelineItems?.nodes;
  if (!Array.isArray(nodes)) {
    throw new TypeError(`claim-provenance: #${number}'s closing-PR response had no timeline -- refusing to `
      + `guess. Got: ${JSON.stringify(parsed ?? null).slice(0, 200)}`);
  }
  return nodes;
}

function refuseWithoutCreatedAt(pr: ParsedJson, number: number): void {
  if (typeof pr.createdAt !== "string" || pr.createdAt === "") {
    throw new Error(`claim-provenance: #${number}'s closing PR #${pr.number} came back with no createdAt -- `
      + "refusing to guess which side of #839 it was opened on, because read as the earlier side it leaves "
      + "the finding.");
  }
}

function closingPrRecord(pr: ParsedJson): ClosingPr {
  return {
    number: pr.number,
    headRefName: typeof pr.headRefName === "string" ? pr.headRefName : "an unrecorded branch",
    merged: pr.merged === true,
    createdAt: pr.createdAt,
    sessionLabels: (pr.labels?.nodes ?? []).map((label: ParsedJson) => label?.name)
      .filter((n: unknown) => typeof n === "string" && n.startsWith(SESSION_PREFIX)),
  };
}
