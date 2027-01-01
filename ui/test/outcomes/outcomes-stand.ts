/**
 * The answer is the instance's own: the real route (`outcomesAnswer`) answers over an outcome log and a host file in a scratch folder, so the figures, the words a dollar figure is priced at and the refusal of an unreadable log are the backend's.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { MergedPull } from "../../../src/plugins/contracts/code-host-merged-pulls.types.ts";
import type { OutcomeRecord, OutcomeReview, OutcomeRound, PriceRow } from "../../../src/ticket-mode/outcomes/index.types.ts";
import { appendOutcome, outcomeRecordOf, outcomesPath } from "../../../src/ticket-mode/outcomes/outcome-record.ts";
import { pricesOf } from "../../../src/ticket-mode/outcomes/prices-config.ts";
import { outcomesAnswer } from "../../../src/ticket-mode/outcomes/route.ts";
import type { RetroEvent } from "../../../src/ticket-mode/retro-figures/record.types.ts";
import { scorecardOf } from "../../../src/ticket-mode/scorecard/scorecard.ts";
import type { ScorecardSources } from "../../../src/ticket-mode/scorecard/scorecard.types.ts";
import type { RetroAnswer } from "../../src/api/types.ts";
import { standFetch } from "../fixtures.ts";
import { HERE } from "../fixtures/stand-defaults.ts";
import type { MergedAt, OutcomesFetch, OutcomesFetchOptions, OutcomesFiles, OwnRoutes, Run, ScorecardState } from "./outcomes-stand.types.ts";

export const DAY = 24 * 60 * 60 * 1000;
/** The instance's clock: the end of the week the page opens on. */
export const NOW = Date.parse("2026-11-14T12:00:00Z");
const MILLION = 1_000_000;
export const OPUS = "claude-opus-5-5";
export const SONNET = "claude-sonnet-5-5";

/** `input` and `output` million tokens of `model`. */
const spent = (model: string, input: number, output: number) => ({ [model]: { input: input * MILLION, output: output * MILLION, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } });
const round = (at: number, outcome: string, tokens: ReturnType<typeof spent>): OutcomeRound => ({ startedAt: at - 1, endedAt: at, outcome, tokens });
const review = (pr: string, verdict: string, at: number): OutcomeReview => ({ pr, head: `h${at}`, verdict, posted: at, at, tokens: spent(OPUS, 0, 0) });

const record = ({ ticket, model, effort, labels, prs, rounds, reviews }: Run): OutcomeRecord =>
  outcomeRecordOf({ ticket, model, effort, repos: ["agent-org"], labels, prs }, { since: rounds[0].endedAt - 1, rounds, ...(reviews !== undefined && { reviews }) });

const PR = "https://github.com/a11ign/agent-org/pull/";

/**
 * The week of the ticket's acceptance: runs on opus/high and sonnet/medium in agent-org.
 *   A11-1 opus/high: 1 round, 1 PR approved at its first review, 1M in and 1M out of Opus.
 *   A11-2 opus/high: 2 rounds (the first asked a person), 1 PR blocked then approved, 1M in of Opus.
 *   A11-3 sonnet/medium: 1 round, 1 PR approved at its first review, 1M in of Sonnet.
 * And A11-9, three weeks before: outside the window.
 */
export const WEEK: readonly OutcomeRecord[] = [
  record({ ticket: "A11-1", model: "opus", effort: "high", labels: ["Feature"], prs: [`${PR}1`], rounds: [round(NOW - DAY, "ready-pr", spent(OPUS, 1, 1))], reviews: [review(`${PR}1`, "convinced", NOW - DAY + 1)] }),
  record({ ticket: "A11-2", model: "opus", effort: "high", labels: ["Bug"], prs: [`${PR}2`], rounds: [round(NOW - 3 * DAY, "needs-human", spent(OPUS, 0.5, 0)), round(NOW - 2 * DAY, "ready-pr", spent(OPUS, 0.5, 0))],
    reviews: [review(`${PR}2`, "not-convinced", NOW - 3 * DAY + 1), review(`${PR}2`, "convinced", NOW - 2 * DAY + 1)] }),
  record({ ticket: "A11-3", model: "sonnet", effort: "medium", labels: ["Bug"], prs: [`${PR}3`], rounds: [round(NOW - 4 * DAY, "ready-pr", spent(SONNET, 1, 0))], reviews: [review(`${PR}3`, "convinced", NOW - 4 * DAY + 1)] }),
  record({ ticket: "A11-9", model: "opus", effort: "high", labels: ["Bug"], prs: [`${PR}9`], rounds: [round(NOW - 21 * DAY, "ready-pr", spent(OPUS, 9, 9))] }),
];

/** A scratch instance holding `records` in its outcome log, and a host file naming `prices`. */
export function outcomesFiles(records: readonly OutcomeRecord[] = WEEK, prices?: readonly PriceRow[]): OutcomesFiles {
  const stateDirectory = mkdtempSync(join(tmpdir(), "outcomes-page-"));
  const hostPath = join(stateDirectory, "host.json");
  for (const each of records) appendOutcome(outcomesPath(stateDirectory), each);
  const setPrices = (rows: readonly PriceRow[] | undefined) => writeFileSync(hostPath, JSON.stringify({ tickets: rows === undefined ? {} : { prices: rows } }));
  setPrices(prices);
  return { stateDir: stateDirectory, hostPath, setPrices, setLog: (text) => writeFileSync(outcomesPath(stateDirectory), text) };
}

const SITE_PR = "https://github.com/a11ign/site/pull/1";

const merge = (ticket: string, at: number, { url, repository = "agent-org" }: MergedAt): RetroEvent => ({ ticket, repos: [repository], kind: "merged", url, at });

/** What the scorecard's week holds merged: A11-1 to A11-3 in agent-org and A11-4 in site. */
const MERGES: readonly RetroEvent[] = [
  merge("A11-1", NOW - DAY + 2, { url: `${PR}1` }),
  merge("A11-2", NOW - 2 * DAY + 2, { url: `${PR}2` }),
  merge("A11-3", NOW - 4 * DAY + 2, { url: `${PR}3` }),
  merge("A11-4", NOW - 5 * DAY, { url: SITE_PR, repository: "site" }),
];

const hosted = ({ url = "", at }: RetroEvent): MergedPull => {
  const mergedAt = new Date(at).toISOString();
  return { url, repository: "a11ign/agent-org", number: 1, openedAt: mergedAt, mergedAt, firstReviewAt: null, approvedAt: null, removals: [], follows: { reverts: [], causedBy: [] } };
};

/** The sources of each scorecard the stand answers with: a week of merges, a board that reads nothing, and a week in which nothing finished. */
const SOURCES: Readonly<Record<ScorecardState, Partial<ScorecardSources>>> = {
  full: { record: { begun: NOW - 30 * DAY, personSince: NOW - 30 * DAY, events: [...MERGES] }, outcomes: WEEK, pulls: [{ repository: "a11ign/agent-org", pulls: MERGES.map((each) => hosted(each)) }], queue: { entries: [], max: 1, paused: false }, prices: pricesOf(undefined) },
  unknown: { record: null, outcomes: null, pulls: null, queue: null, prices: null },
  empty: { record: { begun: NOW - 30 * DAY, personSince: NOW - 30 * DAY, events: [] }, outcomes: [], pulls: [], queue: { entries: [], max: 1, paused: false }, prices: pricesOf(undefined) },
};

/**
 * A `fetch` whose `/api/outcomes` is the real route over `files` at {@link NOW}, or `fails`, whose `/api/retro` answers for `scorecard`, and whose every other call is the shell's stand-in over `stand`. A price changed in the host file is in the next read, as on an instance.
 */
export function outcomesFetch(files: OutcomesFiles, { stand = { connections: [HERE] }, fails, scorecard = "full" }: OutcomesFetchOptions = {}): OutcomesFetch {
  const shell = standFetch(stand);
  const serve = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input);
    const answer = answerOwn(path, { files, fails, scorecard });
    if (answer === null) return shell(input, init);
    shell.paths.push(path);
    return answer;
  };
  return Object.assign(serve as OutcomesFetch, { paths: shell.paths });
}

/** The stand's own answer to `path`, its outcomes over `files` or as `fails` and its retro for `scorecard`, or null for a route the shell's stand-in answers. */
function answerOwn(path: string, { files, fails, scorecard }: OwnRoutes): Response | null {
  const [, route, query = ""] = /\/api\/(outcomes|retro)(?:\?(.*))?$/.exec(path) ?? [];
  if (route === undefined) return null;
  const asked = new URLSearchParams(query);
  if (route === "retro") return Response.json(retroAnswerOf(scorecard, asked));
  const [status, body] = fails === undefined ? outcomesAnswer({ stateDir: files.stateDir, hostPath: files.hostPath, now: NOW }, asked) : [fails.status, { error: fails.error }];
  return Response.json(body, { status, headers: { "Content-Type": "application/json" } });
}

/**
 * What `/api/retro` answers for `state`: the instance's own scorecard of the week before {@link NOW}, or of the period the query names.
 * @param state which sources the instance holds
 * @param query the query of the read
 */
export function retroAnswerOf(state: ScorecardState, query: URLSearchParams): RetroAnswer {
  const since = Number(query.get("since") ?? NOW - 7 * DAY);
  const until = Number(query.get("until") ?? NOW);
  const window = { since, until };
  const sources: ScorecardSources = { record: null, outcomes: null, sendBacks: [], waitDays: { since: "2026-10-01", days: {} }, stalls: [], pulls: null, removals: [], pullsBeforeRead: true, repositories: ["a11ign/agent-org"], notRead: [], queue: null, prices: null, ...SOURCES[state] };
  return { since, until, previousSince: since - (until - since), time: [], inTwoRepositories: 0, tallies: [], isWhole: true, notes: [], scorecard: scorecardOf(sources, window) };
}
