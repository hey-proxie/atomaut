/** One improvement row per low question, never a second while one is open: the tracker is read on every run, so it is the memory of what is being worked. */
import { rows } from "../../plugins/rows.ts";
import type { ConfidenceReading, ConfidenceRow } from "../provider-confidence.types.ts";
import type { CandidatePlan, ErrorWithMessage, ErrorWithStderr, FilingIo, Gh, Outcome, Tracked, TrackedListing } from "../provider-low-confidence.types.ts";
import { CLASS_LABEL, improvementArgv, improvementTitle } from "./improvement-row.ts";
import { lowConfidenceQuestions, questionKey } from "./low-questions.ts";

/** A bare `#N` names a row of the home tracker, which the label and the row are filed into; the declaration is not read here, since `--question` answers on a host with no project. */
const CLASS_LABEL_DESCRIPTION = "A question the decision provider is often unsure of: its improvement row (#4750)";
/** `gh issue list` is asked for this many rows; a listing that fills it may be cut short, so it is refused rather than read as complete. */
const LIST_LIMIT = 200;

const messageOf = (error: unknown): string => String((error as ErrorWithMessage)?.message ?? error).split("\n", 1)[0].slice(0, 200);

/**
 * FILE ONE IMPROVEMENT ROW PER LOW-CONFIDENCE QUESTION, by key, never a second while one is open. Returns `{}` and asks `gh` nothing when no use is on or no question qualifies, so a host
 * without the provider is exactly as it was. NEVER THROWS: a refusal is the question's `refused`, and the next run tries again. It does not reuse `fileClassRepeats`: that files once per class and only at a second closed occurrence, and this needs one row per question.
 *
 * @param reading the decision log's reading for the window
 * @param io the uses, the code host's program, the repository, the row filer and the session
 */
export function fileLowConfidence(reading: ConfidenceReading, io: FilingIo): Record<string, Outcome> {
  const { file, skipped } = candidates(reading, io);
  const outcomes = { ...skipped };
  for (const row of file) outcomes[questionKey(row)] = fileOne(row, reading, io);
  return outcomes;
}

/**
 * THE QUESTIONS THIS RUN WOULD FILE AND THE ONES IT WOULD HOLD BACK, by key. Reads the tracker once, and only when a question is a candidate. A tracker that cannot be read files nothing, since not seeing an open row is not seeing none.
 *
 * @param reading the decision log's reading for the window
 * @param io the uses switched on, the code host's program, the tracker's repository and the thresholds
 */
export function candidates(reading: ConfidenceReading, io: Pick<FilingIo, "uses" | "run" | "repo" | "options">): CandidatePlan {
  const asked = lowConfidenceQuestions(reading, io.options).filter((row) => io.uses.has(row.use));
  if (asked.length === 0) return { file: [], skipped: {} };
  const tracked = listTracked(io.run, io.repo);
  if ("unreadable" in tracked) return refusedAll(asked, tracked.unreadable);
  return planFiling(asked, tracked, reading.since);
}

/**
 * The rows of the class, open and closed. A listing of `LIST_LIMIT` or more is refused, never read as the whole: it is the population the filing's duplicate check may not guess at. The rows are read as a connection, not a search: the old `--label` listing was a GitHub search, and the code host's read throws for a read that is not a list.
 *
 * @param run the code host's program
 * @param repository the repository the tracker is in
 */
function listTracked(run: Gh, repository: string): TrackedListing {
  try {
    return checkedListing(rows().labelledRowsOf({ repo: repository, label: CLASS_LABEL, run }));
  } catch (error) {
    return { unreadable: messageOf(error) };
  }
}

function checkedListing(listed: Tracked[]): TrackedListing {
  if (listed.length >= LIST_LIMIT) return { unreadable: `the listing filled its ${LIST_LIMIT}-row limit and may be cut short` };
  return listed;
}

function planFiling(asked: readonly ConfidenceRow[], tracked: readonly Tracked[], since: number): CandidatePlan {
  const skipped: Record<string, Outcome> = {};
  const file: ConfidenceRow[] = [];
  for (const row of asked) {
    const why = heldBack(row, tracked, since);
    if (why === undefined) file.push(row);
    else skipped[questionKey(row)] = { skipped: why };
  }
  return { file, skipped };
}

/**
 * Why a question is not filed this run, or `undefined` when it should be: an open row of its title, or one that closed after the window began.
 *
 * The tracker is read on every run, so it is the memory of what is already being worked. A row that closed inside the window also holds the question back, because the window still contains the decisions that made it low; refiling then would open a twin the minute the fix merged.
 *
 * @param row the question's row in the reading
 * @param tracked the class's rows, open and closed
 * @param since the start of the window, in milliseconds
 */
function heldBack(row: ConfidenceRow, tracked: readonly Tracked[], since: number): string | undefined {
  const title = improvementTitle(row);
  const open = tracked.find((entry) => entry.title === title && entry.state.toUpperCase() === "OPEN");
  if (open !== undefined) return `#${open.number} is open for it`;
  const recent = tracked.find((entry) => entry.title === title && entry.closedAt !== null && Date.parse(entry.closedAt) > since);
  return recent === undefined ? undefined : `#${recent.number} closed inside the window, which still holds the decisions that made it low`;
}

function refusedAll(asked: readonly ConfidenceRow[], unreadable: string): CandidatePlan {
  return { file: [], skipped: Object.fromEntries(asked.map((row) => [questionKey(row), { refused: `the tracker could not be read, so no open row could be ruled out: ${unreadable}` }])) };
}

function fileOne(row: ConfidenceRow, reading: ConfidenceReading, io: FilingIo): Outcome {
  try {
    rows().ensureTriageLabel({ repo: io.repo, label: CLASS_LABEL, description: CLASS_LABEL_DESCRIPTION, run: io.run });
    return { filed: rowNumberOf(io.fileRow(improvementArgv(row, reading, io.session))) };
  } catch (error) {
    return { refused: refusalOf(error) };
  }
}

function rowNumberOf(output: string): string {
  const last = output.trim().split("\n").pop() ?? "";
  const match = /\/issues\/(\d+)\s*$/.exec(last);
  return match?.[1] === undefined ? last.slice(0, 200) || "(row-file printed nothing)" : `#${match[1]}`;
}

/**
 * The first line of `row-file`'s stderr that is not empty, which is its refusal; the error's own first line when it wrote none.
 *
 * @param error the error the `row-file` call threw
 */
function refusalOf(error: unknown): string {
  const line = String((error as ErrorWithStderr)?.stderr ?? "").split("\n").find((text) => text.trim() !== "");
  return (line ?? messageOf(error)).trim().slice(0, 200);
}
