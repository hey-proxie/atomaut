// @ts-check
/**
 * One triage run of the board (HEY-675): recorded as started, run over its groups, its verdicts recorded, acted on when `act` is on, and recorded with how it ended. A run with no group judges nothing: it does what an
 * earlier run left undone.
 */
import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { levelLine } from "../../../lib/text/level-line.ts";
import { groupHeld } from "../../board-filing/held/held.ts";
import { readAll } from "../../board-filing/route/held-read.ts";
import { record } from "../../queue-store/triage-record.ts";
import type { TriageActed, TriageFound, TriageRun } from "../../queue-store/triage-runs.types.ts";
import { isGroupable } from "../grouping.ts";
import { runTriage } from "../run.ts";
import type { Repository, Seams, TriageResult } from "../triage.types.ts";
import { act } from "./act.ts";
import { evidenceFor } from "./evidence.ts";
import { heldNotesOf } from "./held-notes.ts";
import { heldBack, holdOf, isNothingStarted } from "./hold.ts";
import type { Hold } from "./hold.types.ts";
import { foundIn, keptVerdicts } from "./run-found.ts";
import { secondTry } from "./second-try.ts";
import { standingOf } from "./standing.ts";
import type { Standing } from "./standing.types.ts";
import type { Acted, EndedRun, FailedRun, Judged, ResultAsk, Started, TriageSweepDependencies } from "./sweep.types.ts";

const NOTHING: TriageResult = { verdicts: [], unjudged: [], closing: [], failures: [], groups: [], refused: [], usd: 0, readerTokens: 0 };

/**
 * Records the run `started` names, runs it, acts on it and records how it ended.
 * @param dependencies what the run needs of the board
 * @param started its settings, its start, why it is due and its groups
 */
export async function recordedRun(dependencies: TriageSweepDependencies, started: Started): Promise<void> {
  const { at, due, groups } = started;
  const run: TriageRun = { at, state: "running", due, notes: groups.length };
  await record.recordTriage({ stateDir: dependencies.stateDir }, run);
  dependencies.log(`triage: started over ${groups.length} notes: ${due}`);
  const hold = holdOf(() => isNothingStarted(dependencies));
  const done = await attemptAsync(() => judgeAndAct(dependencies, { run, started, hold }));
  if (done.ok) await recordEnd(dependencies, run, { found: done.value, wasHit: hold.wasHit() });
  else await recordFailure(dependencies, run, { reason: messageOf(done.error), wasHit: hold.wasHit() });
}

/** The `run` judged and its verdicts recorded, then acted on when `act` is on: what it found and did, read through `dependencies` under the `hold` of the `started` run. */
async function judgeAndAct(dependencies: TriageSweepDependencies, { run, started, hold }: Acted): Promise<TriageFound> {
  const { found, verdicts } = await judge(dependencies, started, hold);
  await record.recordTriage({ stateDir: dependencies.stateDir }, run, verdicts);
  if (!started.settings.act) return found;
  const { acted, failures } = await act({ dependencies, settings: started.settings, hold });
  return { ...found, acted, failures: [...found.failures, ...failures] };
}

async function recordFailure({ stateDir, now, log }: TriageSweepDependencies, run: TriageRun, { reason, wasHit }: FailedRun): Promise<void> {
  const state = wasHit ? "stopped" : "failed";
  await record.recordTriage({ stateDir }, { ...run, state, endedAt: now(), reason });
  log(levelLine(`triage: run ${state}: ${reason}`, wasHit ? "info" : "error"));
}

async function recordEnd({ stateDir, now, log }: TriageSweepDependencies, run: TriageRun, { found, wasHit }: EndedRun): Promise<void> {
  const state = wasHit ? "stopped" : "done";
  await record.recordTriage({ stateDir }, { ...run, state, endedAt: now(), found });
  for (const failure of found.failures) log(levelLine(`triage: failed: ${failure}`, "error"));
  const spent = `$${found.usd.toFixed(2)}, second reader ${found.readerTokens ?? "unknown"} tokens`;
  const did = found.acted === undefined ? `would file ${found.groups.length} tickets and close ${found.closing.length} notes, ${found.left} left held, ${spent}; nothing was changed` : `${actedWords(found.acted)}, ${spent}`;
  log(`triage: run ended (${state}): ${did}`);
}

const named = (keys: readonly string[]): string => (keys.length === 0 ? "" : ` (${keys.join(", ")})`);

const actedWords = ({ filed, queued, closed, added }: TriageActed): string =>
  `filed ${filed.length} tickets${named(filed)}, queued ${queued.length}${named(queued)}, closed ${closed.length} notes, added ${added.length} findings to open tickets`;

/** The run over the `groups` of a started run, under its `settings`, started `at`, those `retrying` tried a second time: what it found and the verdicts to keep. It reads the notes through `dependencies` and asks nothing once `hold` is found held. */
async function judge(dependencies: TriageSweepDependencies, { settings, at, groups, retrying }: Started, hold: Hold): Promise<Judged> {
  const ids = groups.map(({ id }) => id);
  if (groups.length === 0) return { found: foundIn(NOTHING, ids), verdicts: [] };
  const { stateDir, now, queue } = dependencies;
  const { notes, unreadable } = await heldNotesOf({ stateDir, now, queue }, groups, readAll(stateDir).entries);
  const { result, asked, retried, unfetchable, earlier } = await resultOf(dependencies, { settings, notes, groups, retrying, hold });
  return { found: foundIn(result, ids), verdicts: [...unfetchable, ...keptVerdicts({ at, groups, notes: asked, unreadable, retried, earlier, result })] };
}

async function resultOf(dependencies: TriageSweepDependencies, asked: ResultAsk) {
  const { settings, notes, groups, retrying, hold } = asked;
  const { repositories, merged, failures } = await dependencies.code();
  if (repositories.length === 0) throw new Error(`no clone of the board could be read: ${failures.join("; ") || "it names none"}`);
  const [seams, { verdicts, standing }] = [heldBack(dependencies.seams(), hold), await keptIn(dependencies.stateDir)];
  const second = await secondTry({ notes, verdicts, retrying, evidence: evidenceBy(dependencies, repositories, seams) });
  const earlier = ungrouped(standing, groups);
  const openTickets = await dependencies.openTickets();
  const ask = { notes: second.notes, goal: settings.goal, repositories, merged, openTickets, maxUsd: settings.maxUsd, earlier: earlier.map(asEarlier) };
  const found = second.notes.length === 0 ? NOTHING : await runTriage(ask, seams);
  return { result: { ...found, failures: [...failures, ...found.failures] }, asked: second.notes, retried: second.retried, unfetchable: second.unfetchable, earlier: earlier.map((each) => each.kept) };
}

/** A standing note's `note` and `verdict`, as the grouping of a later run is offered them. */
const asEarlier = ({ note, kept: { verdict } }: Standing) => ({ note, verdict });

/** The verdicts the record of the board of `stateDirectory` keeps, and those of them that stand. */
async function keptIn(stateDirectory: string) {
  const kept = await record.triageRecord({ stateDir: stateDirectory });
  const verdicts = kept?.verdicts ?? [];
  return { verdicts, standing: standingOf(verdicts, groupHeld(readAll(stateDirectory).held)) };
}

/** What fetches the evidence an unsure verdict names, from `repositories` by `readPullMerge` and `fileAt`, and by the `evidence` readers of the board. */
const evidenceBy = ({ evidence }: TriageSweepDependencies, repositories: readonly Repository[], { readPullMerge, fileAt }: Seams) =>
  (settledBy: string) => evidenceFor({ repositories, readPullMerge, fileAt, ...evidence }, settledBy);

/** Those of the `standing` verdicts that may still join a group: in none yet, and not among the `judged` of this run. */
function ungrouped(standing: readonly Standing[], judged: Started["groups"]): Standing[] {
  const again = new Set(judged.map(({ id }) => id));
  return standing.filter(({ kept, note }) => !again.has(kept.id) && kept.group === undefined && kept.owner === undefined && isGroupable(note, kept.verdict));
}
