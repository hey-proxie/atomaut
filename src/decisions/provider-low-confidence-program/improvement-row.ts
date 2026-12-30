/** The improvement row filed for one question: its title, its argv and its body, which states the figures it was filed on and no more. */
import type { ConfidenceReading, ConfidenceRow } from "../provider-confidence.types.ts";
import { formatConfidenceReading } from "../provider-confidence-program/reading-table.ts";
import { day, number, percent } from "./figures.ts";
import { MIN_DECISIONS, MIN_UNDER_FLOOR_SHARE, questionKey } from "./low-questions.ts";

/**
 * The ledger class every improvement row carries as `class:provider-low-confidence`. The project's `.agent-org/failure-classes.json` needs an entry for it before a row carrying it closes, or the class-repeat reading names it an unknown class.
 */
export const CLASS_ID = "provider-low-confidence";
export const CLASS_LABEL = `class:${CLASS_ID}`;
/** The session a row is filed as when the caller names none: the gate that will run this. */
const FILER_SESSION = "work-gate";
const MS_PER_HOUR = 3_600_000;
const REPO_KEY = "agent-org";

/** The module that asks each use's questions, so the row's Region names the file whose criteria the work changes. A use not listed gets the shared adapter alone. */
const MODULE_OF_USE: Readonly<Record<string, string>> = {
  "wake-triage": "routes/triage-provider", "duplicate-row": "row-file/duplicate-row",
};
const ADAPTER = "decisions/decision-provider";

export const improvementTitle = (row: Pick<ConfidenceRow, "use" | "question">): string => `Raise the provider's confidence on ${questionKey(row)}`;

/**
 * The argv `row-file` is given: the home tracker (`--tracker=` is its empty key, as for the class row), the class label and the session. Not a defect, so no `--kind`.
 *
 * @param row the question's row in the reading
 * @param reading the decision log's reading for the window
 * @param session the seat the row is filed as
 */
export function improvementArgv(row: ConfidenceRow, reading: ConfidenceReading, session: string = FILER_SESSION): string[] {
  return ["--tracker=", "--label", CLASS_LABEL, `--session=${session}`, "--title", improvementTitle(row), "--body", improvementBody(row, reading)];
}

/**
 * The body of one improvement row: what was read, where the work is, the method, and the commands that say it is done. It states the figures it was filed on and no more.
 *
 * @param row the question's row in the reading
 * @param reading the decision log's reading for the window
 */
export function improvementBody(row: ConfidenceRow, reading: ConfidenceReading): string {
  return [...figuresLines(row, reading), ...barAndScopeLines(), ...regionAndChangeLines(row), ...acceptanceLines(row), ...doneLines(row), ...openCheckLines(row, reading)].join("\n");
}

function figuresLines(row: ConfidenceRow, reading: ConfidenceReading): string[] {
  const key = questionKey(row);
  const floor = row.floor === undefined ? "a floor the log did not name" : `the floor ${row.floor.value}`;
  return [
    "## What it is", "",
    `**The provider was held back by its floor on ${row.underFloor} of ${row.asked} decisions (${percent(row.underFloorShare)}) for \`${key}\`**, between ${day(reading.since)} and ${day(reading.until)}: `
      + `a mean confidence of ${number(row.meanConfidence)} and a median of ${number(row.medianConfidence)} against ${floor}. Each held-back answer took the deterministic rule instead, `
      + "so the provider is asked on this question and not used.", "",
  ];
}

function barAndScopeLines(): string[] {
  return [
    `The bar is MORE than ${percent(MIN_UNDER_FLOOR_SHARE)} of at least ${MIN_DECISIONS} decisions, and a refusal, a 422 or a timeout is not counted (#4750, use 2 of #4627). `
      + "Filed by the filer that read the decision log; nobody had to notice.", "",
    "The provider stays OPTIONAL (chairman, #4627): this row changes the question's wording and state, never whether a provider is needed.", "",
    "The repository is `a11ign/agent-org`; paths are relative to its root.", "",
  ];
}

function regionAndChangeLines(row: ConfidenceRow): string[] {
  return [
    "## Region", "", "```", ...regionFiles(row.use).map((file) => `${REPO_KEY}:${file}`), "```", "",
    "## Change", "",
    "The improvement method is TypeSafe's own guidance (its `confidence` page and the consistency cookbooks for Noul and Choice), as #4751 applied it to the routing questions:", "",
    "1. **Structured `criteria`:** each option carries `what`, `not_for` and `examples`, in place of a one-line description.",
    "2. **A score's `levels`** each carry a `summary` and `signals` (the observable features of a row at that level).",
    "3. **Examples from OUR closed rows,** whose correct answer is now known from the outcome, each cited by row number; at least two per option, none invented.",
    "4. **Trimmed, structured `state`:** only the fields the criteria name, under `MAX_STATE_BYTES`, never an agent-written body.",
    "5. **Tests:** every option has `what`, `not_for` and two examples naming a real row, with a control that fails on an example naming a row that is not in the closed-row list.", "",
  ];
}

function acceptanceLines(row: ConfidenceRow): string[] {
  const unit = regionFiles(row.use).filter((file) => file.endsWith(".test.ts"));
  return [
    "## Acceptance", "", "```bash",
    `cd ~/repos/atomaut && pnpm exec rstest run --config scripts/rstest/rstest.config.* ${unit.join(" ")}`, "```", "",
  ];
}

function doneLines(row: ConfidenceRow): string[] {
  const key = questionKey(row);
  return [
    "## Done-when", "",
    "1. The Acceptance passes and the pull request is merged.",
    `2. After a release carrying the merge and at least ${MIN_DECISIONS} decisions of \`${row.use}\` made on it, \`node src/decisions/provider-low-confidence.ts --question=${key}\` run with \`--since\` `
      + "set to a window that starts AFTER that release exits 0, and its output is quoted on the row beside the reading above. Exit 1 is still low, and exit 2 is too few decisions to say: neither closes the row.", "",
  ];
}

function openCheckLines(row: ConfidenceRow, reading: ConfidenceReading): string[] {
  const span = windowText(reading);
  return [
    "## Open-check", "", "```", transcript(row, reading, span), "```", "",
    "## Fleet", "", "No (source and tests only).", "",
  ];
}

/**
 * The Region of a use's improvement row, as `row-file` reads it: keyed, because the paths are in `a11ign/agent-org` and a bare path is the project's own tree.
 *
 * @param use the provider use the question belongs to
 */
export function regionFiles(use: string): string[] {
  const own = MODULE_OF_USE[use];
  const names = own === undefined ? [ADAPTER] : [own, ADAPTER];
  return names.flatMap((name) => [`src/${name}.ts`, `src/${name}.test.ts`]);
}

/**
 * The reading for ONE question as `provider-confidence.ts` prints it, under its command: what the Open-check shows is pasted from that formatter, not retyped.
 *
 * @param row the question's row in the reading
 * @param reading the decision log's reading for the window
 * @param windowText the window as the command takes it
 */
function transcript(row: ConfidenceRow, reading: ConfidenceReading, windowText: string): string {
  const single: ConfidenceReading = { ...reading, decisions: row.asked, rows: [row] };
  return [`$ node src/decisions/provider-confidence.ts --since ${windowText}`, formatConfidenceReading(single)].join("\n");
}

/**
 * The window as `parseWindow` takes it back (`24h`, `7d`), so the command in the row asks for the span that was read.
 *
 * @param reading the decision log's reading for the window
 */
export function windowText(reading: ConfidenceReading): string {
  const hours = (reading.until - reading.since) / MS_PER_HOUR;
  return Number.isSafeInteger(hours / 24) && hours >= 24 ? `${hours / 24}d` : `${Math.max(1, Math.ceil(hours))}h`;
}
