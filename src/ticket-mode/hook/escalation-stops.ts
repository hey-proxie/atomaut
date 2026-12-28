/**
 * The stops that name the escalation list: a `needs-human` outcome, a working outcome's session wait, or a planner's question, each of which must name an item of the list a person answers.
 */
import { join } from "node:path";

import { escalationItem, offListRefusal, questionEscalation } from "../decisions/escalation.ts";
import { parseFindingsGiven } from "../plan-claims/blocker-findings-check.ts";
import { checkOutcome } from "../ticket-source/outcome.ts";
import type { Wait } from "../wait-on/index.types.ts";
import { FINDINGS_GIVEN_FILE, OUTCOME_FILE, PUBLISH_FILE, QUESTION_FILE, TALK_FILE, WRITER_FILE } from "../worker-files/worker-files.ts";
import type { PlanFolderRow, QuestionPath } from "./escalation-stops.types.ts";
import { firstLine } from "./refusal.ts";
import type { Judgment, OffListQuestions, OutcomeRead, StopIo } from "./stop-types.types.ts";

/**
 * Whether the run's stops are exempt from the escalation list (A11-257): a Talk session, which has a person in its terminal, a new-ticket run, whose grill waits for a person and whose `needs-human` reports a failure, and a
 * publish run, whose `needs-human` reports a failure too. The board leaves a mark for each beside the outcome file.
 * @param ticketDirectory the run's ticket folder
 * @param io the filesystem the check reads
 */
const isExemptFromEscalation = (ticketDirectory: string, io: StopIo): boolean => [TALK_FILE, WRITER_FILE, PUBLISH_FILE].some((file) => io.exists(join(ticketDirectory, file)));
/**
 * The refusal of a stop that is not on the escalation list (A11-257): a `needs-human` outcome that names no item of the list, or a `planned` one that leaves a `QUESTION.md` naming none. It is a {@link Judgment}, so it
 * is counted and bounded like every other refusal: past {@link MAX_STOP_REFUSALS} the stop is allowed, and the board marks it "Off the escalation list:" so that it is seen and counted. Null for a stop that stands, a run that is exempt,
 * and an outcome the contract refuses (the next judgment names that). Only the items of the escalation list reach a person.
 * @param ticketDirectory the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param io the filesystem the judgment reads and writes
 */
export function offListStop(ticketDirectory: string, { text }: OutcomeRead, io: StopIo): Judgment | null {
  if (isExemptFromEscalation(ticketDirectory, io)) return null;
  const checked = checkOutcome(text);
  if ("problem" in checked) return null;
  const { outcome } = checked;
  if (outcome.kind === "needs-human") return escalationItem(outcome.escalation) === undefined ? offListOutcome(join(ticketDirectory, OUTCOME_FILE), outcome.escalation) : null;
  if (outcome.kind === "working") return offListSessionWait(join(ticketDirectory, OUTCOME_FILE), outcome.waits ?? []);
  return outcome.kind === "planned" ? offListQuestion(offListQuestions(ticketDirectory, io)) : null;
}

/**
 * The `QUESTION.md` files of a planning run's plan folders (the list its brief wrote lists them) that name no item of the escalation list. A run with no such list has none to check. A list that is there and cannot be read is
 * `unread` and never an empty answer: the stop is then allowed out loud, as the other plan checks allow it, and the board's own check of a `QUESTION.md` marks one that names no item (`pool-settle.ts`).
 * @param ticketDirectory the run's ticket folder
 * @param io the filesystem the check reads
 */
function offListQuestions(ticketDirectory: string, io: StopIo): OffListQuestions {
  const given = join(ticketDirectory, FINDINGS_GIVEN_FILE);
  const listed = io.exists(given);
  return listed ? givenQuestions(given, io) : { found: [] };
}

function givenQuestions(given: string, io: StopIo): OffListQuestions {
  try {
    const rows = parseFindingsGiven(io.read(given));
    return rows === null ? { unread: `${given} is not a list of tickets` } : { found: questionsAmong(rows, io) };
  } catch (error) {
    return { unread: `${given} cannot be read (${firstLine(error)})` };
  }
}

function questionsAmong(rows: readonly PlanFolderRow[], io: StopIo): QuestionPath[] {
  return rows.flatMap(({ key, planDir: planDirectory }) => {
    const path = join(planDirectory, QUESTION_FILE);
    return io.exists(path) && escalationItem(questionEscalation(io.read(path))) === undefined ? { key, path } : [];
  });
}

/**
 * The judgment of a `working` outcome in `file` that waits on a person's session without naming an item of the list (A11-460), or null when every `session` wait names one, or there is none. Waits on jobs, runs and CI name no person.
 * @param file the outcome file's path
 * @param waits the events the outcome declares it waits on
 */
function offListSessionWait(file: string, waits: readonly Wait[]): Judgment | null {
  const off = waits.flatMap((wait) => (wait.kind === "session" && escalationItem(wait.escalation) === undefined ? [wait] : []));
  if (off.length === 0) return null;
  const named = off.map(({ ask, escalation }) => `"${ask.slice(0, 80)}" ${escalation === undefined ? "names no item" : `names "${escalation}", which is not an item`}`).join("; ");
  return { ask: offListRefusal(`${file} is a working outcome that waits on the person's session without naming an item of the escalation list (\`{ "session": "<ask>", "escalation": "<id>" }\`): ${named}. If a command on this host can read the fact, run it now and quote its output as the evidence instead`), stuck: `on a working outcome in ${file} whose session wait is not on the escalation list, so this one is allowed and the board marks it "Off the escalation list"` };
}

/**
 * The judgment of a `needs-human` outcome in `file` that names no item of the list.
 * @param file the outcome file's path
 * @param named what the outcome wrote in `escalation`, if anything
 */
function offListOutcome(file: string, named: string | undefined): Judgment {
  const wrote = named === undefined ? "names no item" : `names "${named}", which is not an item`;
  return { ask: offListRefusal(`${file} is a needs-human outcome that ${wrote} of the escalation list`), stuck: `on a needs-human outcome in ${file} that is not on the escalation list, so this one is allowed and the board marks it "Off the escalation list"` };
}

/**
 * The judgment of the planner's `QUESTION.md` files that name no item of the list, or null when there are none. An unreadable list of plan folders allows the stop out loud.
 * @param checked the questions found, or the reason the list could not be read
 */
function offListQuestion(checked: OffListQuestions): Judgment | null {
  if ("unread" in checked) return { verdict: { code: 0, say: [`ticket:hook: ${checked.unread}, so the plan's QUESTION.md files were not checked against the escalation list and the stop is ALLOWED; the board marks one that names no item.`] } };
  const questions = checked.found;
  if (questions.length === 0) return null;
  const listed = questions.map(({ key, path }) => `${key}: ${path}`).join("; ");
  return { ask: offListRefusal(`${listed} is a question whose first line is not \`**Escalation:** <id>\` with the id of an item of the escalation list`), stuck: `on a QUESTION.md that is not on the escalation list (${listed}), so this one is allowed and the board marks it "Off the escalation list"` };
}

