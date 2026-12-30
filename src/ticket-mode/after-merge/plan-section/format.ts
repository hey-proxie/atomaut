// @ts-check
/**
 * What a planner is told of the `## After-merge checks` section: its heading, its rules and its exact shape.
 */
import { EVIDENCE_CHARS } from "../checks.ts";
import { OBSERVE_FORMS } from "../observe/spec-parsing/observe-forms.ts";
import { WINDOWED_KINDS } from "../observe/watch-model.ts";
import { WORK_TITLE_CHARS } from "../work.ts";

/** The plan section the planner names each After-merge check's runner in. */
export const AFTER_MERGE_CHECKS_HEADING = "## After-merge checks";

/** The longest a plan's `Evidence:` line may be. */
export const PLANNED_EVIDENCE_CHARS = 200;

/** What a planner of an `agent` check is told of the record its verifier run can leave. */
export const VERIFIER_RECORD_RULE = `A verifier run posts nothing: only its one evidence line, of at most ${EVIDENCE_CHARS} characters, reaches the ticket, so an \`agent\` check's \`Evidence:\` asks for no more than that line can hold.`;

/**
 * The exact shape of the section, as the planner brief shows it and as the board's send-back file repeats it, so the two can never describe two formats. The worked examples are generic, since atomaut is public, so no organisation's own names go in them.
 * Their examples sit inside fences, which {@link sectionLines} skips, so a plan that copies them into its prose is not read as a check.
 */
export const AFTER_MERGE_CHECKS_FORMAT = [
  `The exact format of the \`${AFTER_MERGE_CHECKS_HEADING}\` section:`,
  "",
  "```md",
  AFTER_MERGE_CHECKS_HEADING,
  "",
  "- `<the After-merge line, copied verbatim from the ticket>`",
  "  - Runner: board | agent | ticket | person",
  `  - Ticket: <title of the work, one line, at most ${WORK_TITLE_CHARS} characters>   (only for a \`ticket\` runner)`,
  "  - Reads: <what the run reads, and why nothing has to change first>   (only for an `agent` runner)",
  "  - Escalation: <id>            (only for a `person` runner)",
  "  - Observe: <spec>             (only for a `board` runner)",
  "  - Pass: absent | present      (only for a windowed `Observe:` spec)",
  "  - Window: <30m | 6h | 7d>     (for a windowed `Observe:` spec, or for an `agent` check that cannot be run until that long after release)",
  `  - Evidence: <one line, at most ${PLANNED_EVIDENCE_CHARS} characters: what would close it>`,
  "```",
  "",
  "- Copy the line from the ticket's `### After merge` (or from your `## Moved to After merge`); inner quotes and spacing are matched forgivingly, but the words must be the ticket's.",
  "- A line that holds a backtick goes inside double backticks.",
  `- \`Evidence:\` is one line of at most ${PLANNED_EVIDENCE_CHARS} characters, with no line break.`,
  "- `Escalation:`, `Observe:`, `Pass:`, `Window:`, `Ticket:` and `Reads:` only when they apply.",
  "- `session` is not a runner, and no field names the chairman's session: the org verifies its own work.",
  `- ${VERIFIER_RECORD_RULE}`,
  "",
  "A worked example of a `board` check, of an `agent` check that only reads, and of a `ticket` check, which needs work first:",
  "",
  "```md",
  AFTER_MERGE_CHECKS_HEADING,
  "",
  "- `For a week after release, no run is lost in a restart.`",
  "  - Runner: board",
  "  - Observe: run-log finished \"lost in a restart\"",
  "  - Pass: absent",
  "  - Window: 7d",
  "  - Evidence: the run log of every ticket, quoted if a run was lost",
  "",
  "- `The next release's settings page shows the new field.`",
  "  - Runner: agent",
  "  - Evidence: open the settings page on the host and put the new field's label, as the page shows it, in your evidence line",
  "",
  "- `Two recordings of the start page on the new release show no blank frame.`",
  "  - Runner: ticket",
  "  - Ticket: Record the start page twice on the new release",
  "  - Evidence: the two recordings, each named with its release, and whether either shows a blank frame",
  "```",
].join("\n");

/** What the planner brief says of a ticket's After-merge lines, in the single brief and the batch's, and the exact format of the section that answers it. */
export const AFTER_MERGE_CHECKS_RULE = "When the ticket has After-merge lines, under any heading (bullets under an `After merge` heading, or a line that starts `After merge:`), or your plan moves a line there, name who runs each one after merge. A line labelled so needs no move: "
  + `list them in a plan section \`${AFTER_MERGE_CHECKS_HEADING}\`, one bullet per line, as \`\` - \`<the After-merge line, quoted exactly>\` \`\`, with these bullets indented under it: `
  + "`- Runner: board`, `agent`, `ticket` or `person`; `- Escalation: <id>`, for a `person` runner, the id of the escalation list's item the check needs the person for; "
  + `\`- Observe: <spec>\`, for a \`board\` runner only, one of ${OBSERVE_FORMS.map((form) => `\`${form}\``).join(", ")}; `
  + `\`- Pass: absent | present\` and \`- Window: <30m | 6h | 7d>\`, for the windowed specs (${WINDOWED_KINDS.map((kind) => `\`${kind}\``).join(", ")}); `
  + "an `agent` check that cannot be run until some time after release (\"7 days after release\") takes `- Window:` alone, and the board does not start its verifier run until the window has ended; "
  + `and \`- Evidence: <one line of at most ${PLANNED_EVIDENCE_CHARS} characters saying what would close it>\`, always. `
  + "The org verifies its own work: `session` is not a runner, and the board sends the plan back if it names it or names the chairman's session in any field. "
  + "`board` is for a check the board sees by itself, and it never needs a person: it names its source in `Observe:`, a pass condition and a window. A week-long check (\"for a week, no X happens\") is a `board` check with `Pass: absent` and `Window: 7d`: it passes when the window closes clean, and fails on the first breach, citing the event. "
  + "The window begins when the ticket's change is in a release installed on the host. A source the board cannot read, or a window that closes without the event a `present` check waits for, hands the check to an `agent`. "
  + "`agent` is for everything else the org can do: once the change is in an installed release the board starts a short verifier run, which carries the line and your `Evidence:`, does what the line says on the host, and records passed or failed with evidence; write `Evidence:` so that run knows what to do and what to quote. "
  + "A verifier run only reads. A line that needs something made, switched, captured or deployed first has two homes: a step of this ticket, when a later step of the plan can do the work (the line is then an `agent` check whose `- Reads:` names that step's result, such as `Reads: the recordings step 2 attaches to the ticket; the run makes none`); "
  + `otherwise \`- Runner: ticket\` with \`- Ticket: <title of the work, one line, at most ${WORK_TITLE_CHARS} characters>\`: the board files and queues that ticket when the pull request merges, and a verifier run reads its result. Checks the same work answers take the same title and share one ticket. `
  + "An `agent` line whose words or `Evidence:` suggest work (capture, trial, deploy, switch, make, create, provision, set up, turn on or off, enable, disable) is sent back unless `- Reads:` says what the run reads and why nothing has to change first. "
  + "`person` is only for a check on the escalation list: something only a person may do (outward-facing, money or access, a product decision the person reserved, ...). A check a person would merely run is an `agent` check. "
  + "Quote a line that holds a backtick inside double backticks. The board refuses a plan whose section quotes a line that is not one of the ticket's After-merge lines or the lines your plan moves there, and a plan that leaves out an After-merge line. "
  + `A refusal comes back to you from the board, at most twice, with this format; fix the section and write \`planned\` again.\n\n${AFTER_MERGE_CHECKS_FORMAT}`;
