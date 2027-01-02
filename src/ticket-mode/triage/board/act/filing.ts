// @ts-check
/**
 * Filing the groups (HEY-675) through the one call HEY-674 built: `file_ticket` with `findings`. The filing is recorded before the tracker is asked, so that a record that cannot be written files nothing and the day's
 * ceiling holds. A ticket that was filed and could not be marked is finished with `filing_merge`, and never filed again.
 */
import { Watch, watched } from "../../../accepted-writes/scope.ts";
import { readAll } from "../../../board-filing/route/held-read.ts";
import { record } from "../../../queue-store/triage-record.ts";
import type { TriageFiling } from "../../../queue-store/triage-runs.types.ts";
import type { Acting, Step } from "../act.types.ts";
import { countedToday, dayStart, toFile } from "../pending.ts";
import { isStillWhole } from "../still-whole.ts";
import type { Part } from "../ticket-text.types.ts";
import { errorOf, leaveToOwner } from "./answer.ts";
import type { Filed } from "./answer.types.ts";
import type { Next, Refusal, Turn } from "./filing.types.ts";

/** The most ids one `filing_merge` takes. */
const MERGE_IDS = 20;

export const actOnFiling: Step = async (acting, { standing, filings }) => {
  const { parts, tooLong } = toFile(standing, filings);
  await leaveToOwner(acting.dependencies.stateDir, tooLong, "it is too long to file by itself");
  const { dependencies: { now, room }, settings } = acting;
  const left = Math.min(settings.filePerDay - countedToday(filings, now()).filed, room() ?? Infinity);
  await fileInTurn(acting, { parts, standing, filings, left });
};

/** File the parts of `turn` one after another while the day takes more, for the run `acting` is. */
async function fileInTurn(acting: Acting, turn: Turn): Promise<void> {
  let allowance = turn.left;
  for (const [at, part] of turn.parts.entries()) {
    if (acting.hold.ask()) return;
    allowance -= await takenBy(acting, turn, { part, allowance, at });
  }
}

/**
 * File one part of `turn` when it may be: how much of the day's allowance it took. A try of today that may have reached the tracker is counted already, so its repeat takes none, and so does a part refused before the tracker
 * was asked. `acting` is the run, `next` the part, its place and the allowance left, and the `standing` notes and `filings` of the turn say which it is.
 */
async function takenBy(acting: Acting, { standing, filings }: Turn, next: Next): Promise<number> {
  const { part, allowance, at } = next;
  const { stateDir, now } = acting.dependencies;
  const earlier = filings.find(({ key, ids }) => key === undefined && ids.some((id) => part.ids.includes(id)));
  const isCounted = earlier !== undefined && earlier.at >= dayStart(now());
  const isAllowed = isCounted || allowance > 0;
  const members = standing.filter(({ kept }) => part.ids.includes(kept.id));
  if (!isAllowed || !isStillWhole(stateDir, members)) return 0;
  const isSent = await isTaken(acting, part, earlier ?? newFiling(part, `${now()}-${at}`));
  return isSent && !isCounted ? 1 : 0;
}

const newFiling = ({ ids, importance, serves }: Part, id: string): TriageFiling => ({ id, at: 0, ids, importance, serves });

/** Ask, for the run `acting` is, for the ticket of `part`, recorded as `tried` first. Whether it counts toward the day: it was filed, or the tracker may have taken it. */
async function isTaken(acting: Acting, part: Part, tried: TriageFiling): Promise<boolean> {
  const { stateDir, now } = acting.dependencies;
  const filing = { ...tried, at: now(), ids: part.ids, since: tried.since ?? now() };
  await record.saveFiling({ stateDir }, filing);
  const [status, answer] = await sent(acting, part, tried.since);
  if (status === 200) await recordFiled(acting, filing, answer as Filed);
  else await recordRefused(acting, { filing, part, status, answer });
  return status === 200 || status >= 500;
}

/** The answer the board's `post` gives the filing of `part`; one first asked for at `since` is a repeat, which looks for the ticket before it files (HEY-272). */
function sent({ dependencies: { post } }: Acting, part: Part, since: number | undefined): ReturnType<Acting["dependencies"]["post"]> {
  const send = () => post("/api/tracker/tickets", ticketOf(part));
  return since === undefined ? send() : watched(new Watch(since), send);
}

async function recordRefused({ dependencies: { stateDir }, failures }: Acting, { filing, part, status, answer }: Refusal): Promise<void> {
  if (status < 500) await record.dropFiling({ stateDir }, filing.id);
  failures.push(`"${part.title}" was not filed: ${errorOf(answer)}`);
}

/** What `file_ticket` is sent for a part: its `title`, `description`, `ids` and `repository`. */
const ticketOf = ({ title, description, ids, repository }: Part) =>
  ({ title, description, findings: ids, repo: repository.split("/").at(-1), who: "automatic answer", confirm: true });

async function recordFiled(acting: Acting, { since: _since, ...filing }: TriageFiling, { key, findings, unmarked }: Filed): Promise<void> {
  const filed = { ...filing, key, ...(unmarked !== undefined && { unmarked: findings }) };
  await record.saveFiling({ stateDir: acting.dependencies.stateDir }, filed);
  acting.acted.filed.push(key);
  if (unmarked !== undefined) await markFiled(acting, filed);
}

/** Mark the findings of the ticket of `filing` as in it, for the run `acting` is. Those no longer held need no mark. A refusal is said among the failures, and tried again by a later run. */
async function markFiled(acting: Acting, filing: TriageFiling): Promise<void> {
  const { stateDir } = acting.dependencies;
  const held = new Set(readAll(stateDir).held.map((entry) => entry.id));
  const ids = (filing.unmarked ?? []).filter((id) => held.has(id));
  const refusal = await mergeInto(acting, filing.key as string, ids);
  if (refusal !== null) return void acting.failures.push(`${filing.key} was filed and its findings are not marked yet: ${refusal}`);
  await record.saveFiling({ stateDir }, markedFiling(filing));
}

/** Why the findings `ids` could not be merged into `key` through the board's `post`, as many a call as one takes, or null. */
async function mergeInto({ dependencies: { post } }: Acting, key: string, ids: readonly string[]): Promise<string | null> {
  for (let from = 0; from < ids.length; from += MERGE_IDS) {
    const [status, answer] = await post("/api/filings/merge", { ids: ids.slice(from, from + MERGE_IDS), into: key });
    if (status !== 200) return errorOf(answer);
  }
  return null;
}

const markedFiling = ({ id, at, ids, importance, serves, key, queuedAt, isQueueDropped }: TriageFiling): TriageFiling =>
  ({ id, at, ids, importance, serves, key, queuedAt, isQueueDropped });

export const finishUnmarked: Step = async (acting, { filings }) => {
  const unfinished = filings.filter(({ unmarked }) => unmarked !== undefined);
  for (const filing of unfinished) {
    if (acting.hold.ask()) return;
    await markFiled(acting, filing);
  }
};
