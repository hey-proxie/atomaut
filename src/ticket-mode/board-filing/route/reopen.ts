// @ts-check
/**
 * `POST /api/filings/reopen` (HEY-675): a person opens again a note triage closed, within 30 days. The dismissal is removed from every finding of the note, which the board then holds again, and triage never closes it
 * again. A dismissal a person made is refused. When the run's files are gone, the board cannot hold the note again, so the answer gives its stored text and the call that files it.
 */
import { record } from "../../queue-store/triage-record.ts";
import type { TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import { loadMarks, saveMarks } from "../held/marks.ts";
import type { FilingMarks } from "../held/marks.types.ts";
import { wholeTexts } from "../into-ticket/whole-text.ts";
import { FOUND_PREFIX, WRITER_REQUEST_PREFIX } from "../ledger.ts";
import type { Answer, Body, FilingsBoard, FilingsRequest } from "../route.types.ts";
import { refuse } from "./answers.ts";
import { PREFIX_CHARS } from "./named.ts";

/** How long after triage closed a note it can be opened again. */
export const REOPEN_DAYS = 30;

const REOPEN_MS = REOPEN_DAYS * 24 * 60 * 60 * 1000;

/**
 * The route of `request` on `board`, or undefined when it names another. It is apart from `filingsRoute`, whose routes answer at once.
 * @param board the board's state and clock
 */
export function reopenRoute(board: FilingsBoard, request: FilingsRequest): Promise<Answer> | undefined {
  const { method, path, body } = request;
  return method === "POST" && path === "/api/filings/reopen" ? reopen(board, (body ?? {}) as Body) : undefined;
}

/**
 * Open again the note `body.id` names.
 * @param board the board's state and clock
 * @param body the request's JSON: `id`, a note's or one of its findings', and `confirm`
 */
async function reopen(board: FilingsBoard, body: Body): Promise<Answer> {
  const { id, confirm } = body;
  if (confirm !== true) return refuse(400, "refused: opening a note again needs confirm: true");
  if (typeof id !== "string" || id.length < PREFIX_CHARS) return refuse(400, `id must be the id of a note triage closed, or a prefix of it of at least ${PREFIX_CHARS} characters`);
  const named = await closedNamed(board, id);
  if (named.length !== 1) return refuse(404, named.length === 0 ? `${id} is not a note triage closed` : `${id} names ${named.length} notes: give more of the id`);
  return reopened(board, named[0] as TriageVerdict);
}

/** The verdicts of the closed notes under `stateDir` that `id` names: the note's own id, one of its findings', or a prefix of either. */
async function closedNamed({ stateDir }: FilingsBoard, id: string): Promise<TriageVerdict[]> {
  const kept = await record.triageRecord({ stateDir });
  const closed = (kept?.verdicts ?? []).filter((each) => each.closed !== undefined);
  const exact = closed.filter(({ members }) => members.includes(id));
  return exact.length > 0 ? exact : closed.filter(({ members }) => members.some((member) => member.startsWith(id)));
}

async function reopened(board: FilingsBoard, verdict: TriageVerdict): Promise<Answer> {
  const { stateDir, now } = board;
  const { closed, ...open } = verdict;
  if (closed === undefined || now() - closed.at > REOPEN_MS) return refuse(409, `triage closed it more than ${REOPEN_DAYS} days ago`);
  const marks = loadMarks(stateDir);
  const persons = verdict.members.find((id) => marks.dismissed[id] !== undefined && marks.dismissed[id].reason !== closed.reason);
  if (persons !== undefined) return refuse(409, `${persons} was dismissed by a person, not by triage: nothing was changed`);
  saveMarks(stateDir, without(marks, verdict.members));
  await record.saveVerdicts({ stateDir }, [{ ...open, reopened: now() }]);
  return [200, { sentence: await sentenceOf(board, verdict) }];
}

const without = (marks: FilingMarks, ids: readonly string[]): FilingMarks => ({ ...marks, dismissed: Object.fromEntries(Object.entries(marks.dismissed).filter(([id]) => !ids.includes(id))) });

async function sentenceOf(board: FilingsBoard, { id, members, text }: TriageVerdict): Promise<string> {
  const entries = members.map((member) => ({ id: member, runKey: runKeyOf(member) }));
  const texts = await wholeTexts(board, entries);
  const opened = `${id} is open again, and triage will not close it: the board holds it after its next tracker refresh`;
  if (entries.every((entry) => typeof texts.get(entry.id)?.text === "string")) return opened;
  const stored = text.map(({ title, description }) => `${title}\n${description}`).join("\n\n");
  return `${id} is no longer dismissed, but its run's files are gone, so the board cannot hold it again. File it with file_ticket(title, description, confirm: true), from its stored text:\n\n${stored}`;
}

/** The run the `id` of a worker's finding or of a run's writer request names, or null for another id. */
function runKeyOf(id: string): string | null {
  const prefix = [FOUND_PREFIX, WRITER_REQUEST_PREFIX].find((each) => id.startsWith(each));
  return prefix === undefined ? null : id.slice(prefix.length, id.lastIndexOf(":"));
}
