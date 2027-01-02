// @ts-check
/**
 * Filing the groups (HEY-675) through the one call HEY-674 built: `file_ticket` with `findings`. The filing is recorded before the tracker is asked, so that a record that cannot be written files nothing and the day's
 * ceiling holds. A ticket that was filed and could not be marked is finished with `filing_merge`, and never filed again.
 */
import { readAll } from "../../../board-filing/route/held-read.ts";
import { record } from "../../../queue-store/triage-record.ts";
import type { TriageFiling } from "../../../queue-store/triage-runs.types.ts";
import type { Acting, Step } from "../act.types.ts";
import { countedToday, toFile } from "../pending.ts";
import type { Part } from "../ticket-text.types.ts";
import { errorOf, leaveToOwner } from "./answer.ts";
import type { Filed } from "./answer.types.ts";

/** The most ids one `filing_merge` takes. */
const MERGE_IDS = 20;

export const actOnFiling: Step = async (acting, { standing, filings }) => {
  const { parts, tooLong } = toFile(standing, filings);
  await leaveToOwner(acting.dependencies.stateDir, tooLong, "it is too long to file by itself");
  const { dependencies: { now, room }, settings, hold } = acting;
  const left = Math.min(settings.filePerDay - countedToday(filings, now()).filed, room() ?? Infinity);
  const allowed = parts.slice(0, Math.max(0, left));
  for (const [at, part] of allowed.entries()) {
    if (hold.ask()) return;
    await fileOne(acting, part, `${now()}-${at}`);
  }
};

async function fileOne(acting: Acting, part: Part, id: string): Promise<void> {
  const { stateDir, now, post } = acting.dependencies;
  const { ids, importance, serves } = part;
  const filing: TriageFiling = { id, at: now(), ids, importance, serves };
  await record.saveFiling({ stateDir }, filing);
  const [status, answer] = await post("/api/tracker/tickets", ticketOf(part));
  if (status === 200) return recordFiled(acting, filing, answer as Filed);
  await record.dropFiling({ stateDir }, id);
  acting.failures.push(`"${part.title}" was not filed: ${errorOf(answer)}`);
}

/** What `file_ticket` is sent for a part: its `title`, `description`, `ids` and `repository`. */
const ticketOf = ({ title, description, ids, repository }: Part) =>
  ({ title, description, findings: ids, repo: repository.split("/").at(-1), who: "automatic answer", confirm: true });

async function recordFiled(acting: Acting, filing: TriageFiling, { key, findings, unmarked }: Filed): Promise<void> {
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
