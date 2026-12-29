// @ts-check
/** `GET /api/pulls/record`: a pull request read in full, with what holds it up and why its red checks failed. */

import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { PullRecord } from "../../../plugins/contracts/code-host-pull-record.types.ts";
import { checkFailuresOf, EXCERPT_CHARS,FULL_EXCERPT_CHARS } from "../../check-failures/read-failures.ts";
import { paperworkHoldsNow } from "../../paperwork/held-now.ts";
import { bodyDigest } from "../../pool-reviewers/body-digest.ts";
import { reviewGateWords } from "../../pull-reading/check-verdict.ts";
import { recordsOfPull } from "../../unacquired-jobs/pull.ts";
import { waitSentences } from "../../unacquired-jobs/words.ts";
import type { Answer,PullRouteDependencies } from "../index.types.ts";
import type { PaperworkHoldField,WaitsForRunnerField } from "../pull-route.types.ts";
import { queueRunAsked } from "../queue-run.ts";
import { oldEnough } from "../unchecked-head.ts";
import { resolved } from "./pull-reference.ts";
import { refuse } from "./refusal.ts";

/**
 * `GET /api/pulls/record?pull=<ref>`: the pull request read in full, with `reviewGate` for an open one: what `review` would judge its checks as, and with `failures=1` (or `all`, longer) why each red check failed. With `queue=1`, `queueRun` is the merge queue run that last removed it for a failed check.
 * @param dependencies what the routes read and write through
 * @param query the request's query string, with the pull request named by `pull`, and `failures` when asked
 */
export async function readRecord(dependencies: PullRouteDependencies, query: URLSearchParams): Promise<Answer> {
  const named = await resolved(dependencies, query.get("pull"));
  if ("error" in named) return refuse(400, named.error);
  const { codeHost } = dependencies;
  if (codeHost.readPullRecord === undefined) return refuse(400, "this instance's code host cannot read a pull request in full (its plugin does not implement readPullRecord, code host contract 4.4)");
  const record = await codeHost.readPullRecord(named.pull.url);
  if (record === null) return refuse(503, `could not read ${named.pull.short} from the code host: it may not exist, or the host did not answer`);
  const reviewGate = await reviewGateOf(codeHost, record);
  return [200, { ...record, uncheckedSince: oldEnough(record.uncheckedSince ?? null, dependencies.now()), ...(reviewGate !== null && { reviewGate }), ...paperworkHoldAt(dependencies.stateDir, record), ...waitsForRunnerAt(dependencies, record), ...(await failuresAsked(codeHost, record, query.get("failures"))), ...(await queueRunAsked(codeHost, record, query)) }];
}

/** The `waitsForRunner` field of the answer for `record` (HEY-394): what its runs in `stateDir` wait for from GitHub at its head, or nothing. `codeHost` and `now` are the board's. */
function waitsForRunnerAt({ stateDir, codeHost, now }: PullRouteDependencies, record: PullRecord): WaitsForRunnerField {
  if (stateDir === undefined || record.state !== "open") return {};
  const held = recordsOfPull({ codeHost, now, settings: { stateDir } }, record.url).filter(({ head }) => head === record.head);
  const waitsForRunner = waitSentences(held);
  return waitsForRunner === null ? {} : { waitsForRunner };
}

/**
 * The `paperworkHold` field of a record's answer, or nothing when it is not held or the hold cannot be read.
 * @param stateDirectory the board's state directory, absent on a board that keeps none
 * @param record the pull request read
 */
function paperworkHoldAt(stateDirectory: string | undefined, record: PullRecord): PaperworkHoldField {
  if (stateDirectory === undefined || record.state !== "open") return {};
  const hold = paperworkHoldsNow(stateDirectory)?.find(({ url, head }) => url === record.url && head === record.head);
  if (hold === undefined) return {};
  const { misses, since, body } = hold;
  return { paperworkHold: { misses, since, edited: body !== undefined && body !== bodyDigest(record.body) } };
}

/**
 * The `failures` field of a record's answer, or nothing when the request did not ask.
 * @param codeHost the host the logs are read through
 * @param record the pull request whose red checks are explained
 * @param asked the request's `failures`: `1`, `all` for longer excerpts, or null
 */
async function failuresAsked(codeHost: CodeHost, record: PullRecord, asked: string | null) {
  return asked === null ? {} : { failures: await checkFailuresOf(codeHost, record.checks, asked === "all" ? FULL_EXCERPT_CHARS : EXCERPT_CHARS) };
}

/** What the reviewer's judgement of the pull request `record`, read through `codeHost`, says, or null when it is not open: the record stands without it. */
async function reviewGateOf(codeHost: CodeHost, record: PullRecord): Promise<string | null> {
  return record.state === "open" ? gateAtHead(codeHost, record) : null;
}

/** {@link reviewGateOf} of the open pull request `record`: null when `codeHost` cannot read its review state, or reads it at another head than the record's. */
async function gateAtHead(codeHost: CodeHost, record: PullRecord): Promise<string | null> {
  try {
    const state = await codeHost.readReviewState(record.url);
    return state?.head === record.head ? reviewGateWords(state) : null;
  } catch {
    return null;
  }
}
