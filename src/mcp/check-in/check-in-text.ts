// @ts-check
/** The concise words of `check_in`: its parts in order, each left out when it holds nothing, save the lanes. PURE. */
import { isUnreadable } from "../../lib/unreadable.ts";
import type { UnqueuedRemoval } from "../../plugins/contracts/code-host-unqueued.types.ts";
import type { HostRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import type { RunChange } from "../../ticket-mode/board-routes/run-changes-route.types.ts";
import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import { amountWords } from "../../ticket-mode/host-memory/words.ts";
import type { ProgramThreads } from "../../ticket-mode/host-pressure/pressure-watch/forced-saves.types.ts";
import type { LoopHoldFigures } from "../../ticket-mode/loop-holds/loop-holds.types.ts";
import { piecesWords } from "../../ticket-mode/paperwork/list.ts";
import type { ToldPull } from "../../ticket-mode/pull-routes/unqueued-route.types.ts";
import { agoWords, clockOf, fitLines, oneLine } from "../cap.ts";
import { loadLine, versionLine } from "../logs/host-lines.ts";
import type { LanedItem } from "../needs-attention.types.ts";
import { gatheredWords, unreadWords } from "../read-tools/needs-attention-tool.ts";
import { movedWords, reasonWords, startChecksWords } from "../tickets/queue-words.ts";
import { autoAnswersPart } from "./check-in-auto-answers.ts";
import type { Part } from "./check-in-reads.types.ts";
import type { CheckIn, RunningRow } from "./check-in-record.types.ts";
import type { PressureWithState, Said } from "./check-in-text.types.ts";
import { heldFindingsLine } from "./held-findings.ts";
import { heldPart, longHeldPart } from "./held-pulls.ts";
import { storeLines } from "./store-line.ts";

/** The most bytes a list takes. The items that need a person have no such limit: they are given whole, to be acted on. */
const LIST_BYTES = 1536;
const ERRORS_SHOWN = 5;
/** A waiting ask's sentence ends with what to do, which the cut of the other rows would drop. */
const ASK_WHY_CHARS = 400;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/** The line saying the part `name` could not be read, with its `failure`, or nothing when it was. PURE. */
const unread = (name: string, { failure }: Part<unknown>): string[] => (failure === null ? [] : [`${name}: not read (${oneLine(failure, 160)})`]);

/** `head` and as many of `lines` as fit, or nothing when there are none. PURE. */
const listed = (head: string, lines: readonly string[]): string[] => (lines.length === 0 ? [] : [fitLines(head, lines, { limit: LIST_BYTES })]);

/** The whole concise answer, worded from what is `said`. PURE. */
export function checkInText(said: Said): string {
  return [longHeldPart(said.record.heldPulls), lanesPart(said), autoAnswersPart(said.record), changesPart(said), sendBacksPart(said), retroPart(said), unqueuedPart(said), holdsPart(said), runningPart(said), slotIdlePart(said), waitingRoundsPart(said), heldPart(said.record.heldPulls, said.reads.held), queuedPart(said), hostPart(said), storeLines(said.record), errorsPart(said)].flat().join("\n");
}

/** The lanes' counts, then each item that needs a person, whole: from the `record`, the `reads` that failed, and ages told at `now`. PURE. */
function lanesPart({ record, reads, now }: Said): string[] {
  const { attention } = record;
  const held = heldFindingsLine(reads.filings, now);
  if (attention === null) return [...[...unread("Lanes", reads.queue), ...unread("Lanes", reads.asks)].slice(0, 1), ...held];
  const { counts, items } = attention;
  const head = `needs you: ${counts["needs-you"]} · watching: ${counts.watching} · health: ${counts.health} · held filings: ${counts["findings-waiting"]}${gatheredWords(counts.gathered)}`;
  const blocks = items.filter(({ lane }) => lane === "needs-you").map((item) => itemBlock(item, now));
  return [`${head}${unreadWords(reads.health.failure, reads.signals.failure, reads.filings.failure)}`, ...held, ...blocks];
}

/** One `item` with its whole reason, which holds the question and its options, what acts on it, and its age at `now`. PURE. */
function itemBlock(item: LanedItem, now: number): string {
  const age = item.since === null ? "" : ` (${agoWords(item.since, now)})`;
  const reason = item.reason.replaceAll('\n', '\n  ');
  return `- [${item.kind}] ${item.key ?? "board"}${age}: ${reason}\n  -> ${item.act}`;
}

/** What changed by the `record`, one line each, newest kept; or that the `reads` did not give it. PURE. */
function changesPart({ record, reads }: Said): string[] {
  if (reads.changes.value === null) return unread("Changes", reads.changes);
  if (record.changes.length === 0) return [];
  return [fitLines(`Since ${clockOf(record.since)}:`, record.changes.map(changeLine), { limit: LIST_BYTES, fromEnd: true })];
}

/** The send-backs by kind and the heads held back by the `record`, or that they could not be read. PURE. */
function sendBacksPart({ record }: Said): string[] {
  const counts = record.sendBacks;
  if (counts === null) return ["Sent back: could not be read"];
  const { code, paperwork, unnamed, held } = counts;
  const sent = code + paperwork === 0 ? "none" : `${code} for code, ${paperwork} for paperwork`;
  const noted = unnamed === 0 ? "" : ` (${unnamed} with no Send-back: line, counted as code)`;
  return [`Sent back: ${sent}${noted}.${held === 0 ? "" : ` Held back before a review: ${held}.`}`];
}

/** What is new in the retro or doubled, by the `record`, on one line; nothing when there is none. PURE. */
const retroPart = ({ record }: Said): string[] => (record.retro.length === 0 ? [] : [`New in the retro: ${record.retro.join("; ")}`]);

/** Every approved pull request that is neither armed nor queued, whole, by the `record`, or why the `reads` gave none; then what was not read, so that an unread repository is never taken for one with none. PURE. */
function unqueuedPart({ record, reads }: Said): string[] {
  const repositories = record.unqueued;
  if (repositories === null) return [`Approved but not queued: not read (${oneLine(reads.unqueued.failure ?? "not served", 160)})`];
  const pulls = repositories.flatMap((repository) => repository.pulls ?? []);
  const unarmed = headed("Approved, but neither armed nor queued", pulls.filter(({ armed }) => !armed));
  const armed = headed("Approved and armed, but the head has no check run", pulls.filter((pull) => pull.armed));
  return [...unarmed, ...armed, ...unreadRepositories(repositories)];
}

/** `head` with how many `pulls` there are, then a line for each; nothing when there are none. PURE. */
const headed = (head: string, pulls: readonly ToldPull[]): string[] => (pulls.length === 0 ? [] : [`${head} (${pulls.length}):`, ...pulls.map(unqueuedLine)]);

/** What of `repositories` was not read: those unread, and those only read in part. PURE. */
function unreadRepositories(repositories: NonNullable<CheckIn["unqueued"]>): string[] {
  const unread = repositories.filter(({ pulls }) => pulls === null).map(({ repository }) => repository);
  const inPart = repositories.filter(({ pulls, complete }) => pulls !== null && !complete);
  return [...(unread.length === 0 ? [] : [`Approved but not queued: not read: ${unread.join(", ")}`]), ...inPart.map(({ repository, limit = 100 }) => `${repository}: only its newest ${limit} were read`)];
}

/** One approved `pull` as a line: who opened it, what the queue last did to it, whether it is a draft or held, and what starts the checks of a head that has none. PURE. */
function unqueuedLine(pull: ToldPull): string {
  const { repository, number, title, author, draft, holds, removal, armed, uncheckedSince } = pull;
  const notes = `${draft ? "; draft" : ""}${holds.length === 0 ? "" : `; held (${holds.join(", ")})`}`;
  const queue = removal === null ? (armed ? "" : "never in the merge queue") : removalWords(removal, pull.unstarted);
  const unchecked = uncheckedSince === null ? "" : `no check run on the head since ${clockOf(Date.parse(uncheckedSince))}: ${startChecksWords(repository, number)}`;
  return `- ${repository}#${number} "${oneLine(title, 60)}" by ${author}: ${[queue, unchecked].filter((words) => words !== "").join("; ")}${notes}`;
}

/** What the queue's `removal` was, with the jobs that failed for a failed check, or what the board says of one for jobs GitHub could not start (`unstarted`). PURE. */
function removalWords(removal: UnqueuedRemoval, unstarted: string | undefined): string {
  const what = unstarted ?? `${reasonWords(removal)}${jobsWords(removal)}`;
  return `taken out of the merge queue ${clockOf(Date.parse(removal.at))}: ${what}${movedWords(removal)}`;
}

/** The `failedJobs` in brackets: only a removal whose `reason` is a failed check has any to name. PURE. */
function jobsWords({ reason, failedJobs }: UnqueuedRemoval): string {
  if (reason !== "failed_checks") return "";
  if (failedJobs === null) return " (failed jobs not read)";
  return failedJobs.length === 0 ? " (no failed job named)" : ` (${failedJobs.join(", ")})`;
}

/** Every pull request held for paperwork now by the `record`, with how much is missing and since when told at `now`, or that they could not be read. PURE. */
function holdsPart({ record, now }: Said): string[] {
  const holds = record.paperworkHolds;
  if (isUnreadable(holds)) return ["Held for paperwork: could not be read"];
  if (holds === undefined || holds.length === 0) return [];
  const lines = holds.map(({ url, misses, since }) => `- ${pullLabel(url)}: ${piecesWords(misses.length)} missing, since ${clockOf(since)} (${agoWords(since, now)} ago)`);
  return [`Held for paperwork now (${holds.length}), pr names what is missing:`, ...lines];
}

/** One `change` as a line. PURE. */
const changeLine = (change: RunChange): string => oneLine(`- ${clockOf(change.at)} ${change.key} ${changeWords(change)}`, 200);

/** What happened in `change`, in words. PURE. */
function changeWords(change: RunChange): string {
  if (change.kind === "started") return `started (${change.model} ${change.effort})`;
  if (change.kind === "merged") return `merged ${pullLabel(change.url)}`;
  if (change.kind === "needs-you") return `needs a person: ${change.reason}`;
  if (change.kind !== "finished") return change.kind;
  return `finished: ${change.outcome}${change.reason ? `: ${change.reason}` : ""}`;
}

/** The runs under way by the `record`, or that the `reads` did not give the queue. PURE. */
function runningPart({ record, reads }: Said): string[] {
  if (reads.queue.value === null) return unread("Runs under way", reads.queue);
  return listed(`Under way (${record.running.length}):`, record.running.map(runningLine));
}

/** One run under way as a line: its `key`, `title`, `status`, how long it has been quiet (`quietMs`) and what it `waitsFor`. PURE. */
function runningLine({ key, title, status, quietMs, waitsFor }: RunningRow): string {
  const quiet = quietMs === null ? "last activity unread" : `last did something ${Math.round(quietMs / MINUTE_MS)} min ago`;
  const waits = waitsFor === null ? "" : `; waits for: ${oneLine(waitsFor, 120)}`;
  return `- ${key} ${oneLine(title, 60)} [${status}], ${quiet}${waits}`;
}

/** Each run of the `record` that holds a slot and does nothing while another waits for one (HEY-447). PURE. */
const slotIdlePart = ({ record }: Said): string[] => record.slotIdle.map(({ key, quietMs, waiting }) => `Holds a slot and does nothing: ${key}, ${Math.floor(quietMs / HOUR_MS)} h; ${waiting} waits for one`);

/** Each round on an open pull request the `record` names as waiting long (HEY-450): which, for how long and for what. PURE. */
function waitingRoundsPart({ record }: Said): string[] {
  const rounds = record.waitingRounds;
  const lines = rounds.map(({ key, pulls, waitedMs, why }) => `- ${key} (${pulls.join(", ")}), ${Math.floor(waitedMs / MINUTE_MS)} min: ${oneLine(why, ASK_WHY_CHARS)}`);
  return listed(`Rounds on an open pull request that have waited over 5 min (${rounds.length}):`, lines);
}

/** The queued runs and waiting asks that cannot start, by the `record`, and that the asks could not be read, by the `reads`. PURE. */
function queuedPart({ record, reads }: Said): string[] {
  const { queued, holding, asks } = record;
  const held = holding === null ? [] : [`- ${holding.runs} held by the board: ${oneLine(holding.why, 160)}`];
  const waiting = asks.map(({ key, name, why }) => `- ${key} ${name}: ${oneLine(why, ASK_WHY_CHARS)}`);
  const lines = [...held, ...waiting, ...queued.map(({ key, why }) => `- ${key}: ${oneLine(why, 160)}`)];
  return [...listed(`Cannot start (${asks.length + queued.length + (holding?.runs ?? 0)}):`, lines), ...unread("Waiting asks", reads.budget)];
}

/** The host from the `reads`: load, pressure with free memory, and the board's version as it stands at `now`. PURE. */
function hostPart({ reads, now }: Said): string[] {
  const host = reads.host.value;
  const thread = boardThreadLine(reads.health.value?.figures?.loopHolds);
  if (host === null) return [`Host: unknown (/api/host: ${oneLine(reads.host.failure ?? "not served", 160)})`, ...thread];
  return [loadLine(host, now), pressureLine(host), ...diskLine(host), ...thread, versionLine(host.update, now)];
}

/** How often the board thread was held over a second in the last hour, and the longest, with its call and nearest frame, as the board's `holds` say (HEY-490); nothing from a board that does not say. PURE. */
function boardThreadLine(holds: LoopHoldFigures | undefined): string[] {
  if (holds === undefined) return [];
  const { lastHour, longestMs, longestIn } = holds;
  if (lastHour === 0) return ["Board thread: no hold over 1 s in the last hour"];
  const times = `${lastHour} time${lastHour === 1 ? "" : "s"}`;
  const nearest = (longestIn ?? "").split(" < ", 1)[0];
  return [`Board thread: held over 1 s ${times} in the last hour, the longest ${(longestMs / 1000).toFixed(1)} s in ${oneLine(nearest, 160)}`];
}

/** Whether the host is calm or under `pressure` and of what, and its free memory. PURE. */
function pressureLine({ pressure }: HostRead): string {
  if (pressure === undefined || "unavailable" in pressure) return "Pressure: not read on this host, nor its free memory";
  const { state, availableBytes, totalBytes, swapTotalBytes, swapUsedBytes } = pressure;
  const memory = amountWords({ availableBytes, totalBytes, swapTotalBytes, swapFreeBytes: swapTotalBytes - swapUsedBytes });
  return `Pressure: ${state}${stalledWords(pressure)}; ${memory}`;
}

/** What forces the disk's saves, as the host's `pressure` says it (HEY-487), on one line; nothing on a calm disk and from a board that does not say. PURE. */
function diskLine({ pressure }: HostRead): string[] {
  const saves = pressure !== undefined && "forcedSaves" in pressure ? pressure.forcedSaves : undefined;
  if (saves === undefined) return [];
  if ("unreadable" in saves) return [`Disk: what waits for a forced save cannot be read (/proc wchan: ${oneLine(saves.unreadable, 80)})`];
  const [first, ...others] = saves.programs;
  if (first === undefined) return ["Disk: no thread seen waiting for a forced save"];
  const named = others.map((program) => `; ${program.threads} ${verbFor(program.threads)} ${programWords(program)}`);
  return [`Disk: ${first.threads} of ${saves.waiting} thread${saves.waiting === 1 ? "" : "s"} waiting for a forced save ${verbFor(first.threads)} ${programWords(first)}${named.join("")}`];
}

const verbFor = (count: number): string => (count === 1 ? "was" : "were");

/** A `program` with its `runs` and their counts, as `chrome-headless (A11-1052 41, A11-1042 16)`; its name alone when no run holds it. PURE. */
function programWords({ program, runs }: ProgramThreads): string {
  if (runs.every(({ run }) => run === null)) return program;
  return `${program} (${runs.map(({ run, threads }) => `${run ?? "no run"} ${threads}`).join(", ")})`;
}

/** What stalls (`psi`) on a host whose `state` is not calm, or nothing. PURE. */
function stalledWords({ state, psi }: PressureWithState): string {
  if (state === "calm") return "";
  const stalled = (["memory", "cpu", "io"] as const).filter((name) => psi[name].some.avg10 > 0).map((name) => `${name} ${Number(psi[name].some.avg10.toFixed(1))}%`);
  return stalled.length === 0 ? "" : ` (stalled: ${stalled.join(", ")})`;
}

/** The errors that repeat in the `record`, at most {@link ERRORS_SHOWN}, saying from the `reads` when they are one host's own. PURE. */
function errorsPart({ record, reads }: Said): string[] {
  if (reads.errors.value === null) return unread("Errors", reads.errors);
  const { ownHost: own, storeDown } = reads.errors.value;
  const down = storeDown === undefined ? "" : ": the monitoring store could not be reached";
  const lines = record.errors.slice(0, ERRORS_SHOWN).map(({ host, unit, total, example }) => `- ${total}× ${host} ${unit}: ${oneLine(example, 160)}`);
  return listed(`Errors since ${clockOf(record.since)}${own === undefined ? "" : ` (${own}'s own journal only${down})`}:`, lines);
}
