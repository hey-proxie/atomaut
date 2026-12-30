// @ts-check
/**
 * The request and the brief of a migration pass (A11-302): the checks it re-reads, the rules of a runner, and the outcome file's shape.
 */
import { ESCALATION_IDS } from "../../decisions/escalation.ts";
import type { CheckRecord } from "../checks.ts";
import { OBSERVE_FORMS } from "../observe/spec-parsing/observe-forms.ts";
import { PLANNED_EVIDENCE_CHARS, VERIFIER_RECORD_RULE } from "../plan-section/format.ts";

/**
 * The request a migration pass is queued with. PURE.
 * @param ids the ids of the checks the pass is given
 */
export const migrationRequest = (ids: readonly string[]): string => `Migrate ${ids.length} After-merge checks: ${ids.join(", ")}`.slice(0, 400);

/**
 * The brief of a migration pass: the checks it re-reads, the rules of a runner, and the outcome file's shape. PURE.
 * @param checks the checks the pass re-reads
 * @param directory the folder the pass writes its outcome file in
 * @param now the time, in ms
 */
export function migrationBriefSections(checks: readonly CheckRecord[], directory: string, now: number): string {
  const day = 24 * 60 * 60_000;
  const listed = checks.map((check) => `- \`${check.id}\` (${check.key}${check.url === null ? "" : `, ${check.url}`}; listed ${Math.floor((now - check.listedAt) / day)} days ago; recorded runner: ${check.runner}${check.owner === null ? ", no owner named" : `, owner: ${check.owner}`})\n  > ${check.line.replaceAll('\n', ' ')}`).join("\n");
  return migrationHeadOf(checks.length, listed) + decideSection() + lookSection() + migrationOutcomeHeadOf(directory) + outcomeExampleSection() + evidenceNoteSection();
}

function migrationHeadOf(count: number, listed: string): string {
  return `# Migrate ${count} After-merge checks

You are the planner pass of a one-time migration. The org verifies its own work, and the person's session is no longer a runner of After-merge checks. These checks stand open on a runner that no longer exists (the session, or nobody), and some are days old. Re-read each one, and decide it yourself: nobody will answer a question.

## The checks

${listed}
`;
}

function decideSection(): string {
  return `
## What to decide for each

- **\`board\`**, for a check the board can watch itself. It needs \`observe\` (one of ${OBSERVE_FORMS.map((form) => `\`${form}\``).join(", ")}), and for the windowed ones \`pass\` (\`absent\` or \`present\`) and \`window\` (\`30m\`, \`6h\`, \`7d\`). A week-long check ("for a week, no X happens") is \`board\` with \`pass: "absent"\` and \`window: "7d"\`: it passes when the window closes clean and fails on the first breach.
- **\`agent\`**, for a check a short verifier run can do on the host once the change is installed: it reads the line and your \`evidence\`, does what it says, and records passed or failed. Make \`evidence\` say what to do and what to quote. ${VERIFIER_RECORD_RULE} A check that cannot be run until some time after release ("7 days after release") takes \`window\` (\`30m\`, \`6h\`, \`7d\`) and no \`observe\` or \`pass\`: the board starts its run only when the window has ended.
- **\`person\`**, only for something only a person may do, with \`escalation\` set to an id of the escalation list (${ESCALATION_IDS.join(", ")}). Name, licence and a message to an outside organisation are the person's; a check the person would merely run is an \`agent\` check.
- **\`superseded\`**, with a \`reason\`, when the check no longer applies: a machine is frozen by policy or no longer in use, the cutover plainly happened, the thing was replaced. Read the ticket and the code before you say so; do not supersede a check only because it is old.
`;
}

function lookSection(): string {
  return `
Look at the ticket each check belongs to, in the tracker (read only), and at the repositories on this machine. Change nothing.
`;
}

function migrationOutcomeHeadOf(directory: string): string {
  return `
## The outcome file

Write \`${directory}/outcome.json\` as the last thing you do, with one entry for each check above:
`;
}

function outcomeExampleSection(): string {
  return `
\`\`\`json
{ "kind": "migrated", "checks": [
  { "id": "A11-12#1", "runner": "board", "observe": "run-log finished \\"lost in a restart\\"", "pass": "absent", "window": "7d", "evidence": "the run log, quoted if a run was lost" },
  { "id": "A11-13#1", "runner": "agent", "evidence": "run the command on the host and put the version it prints in your evidence line" },
  { "id": "A11-14#1", "runner": "person", "escalation": "legal", "evidence": "the person's choice, recorded on the ticket" },
  { "id": "A11-15#1", "runner": "superseded", "reason": "that machine is frozen by policy, so this check cannot run" }
] }
\`\`\`
`;
}

function evidenceNoteSection(): string {
  return `
\`evidence\` and \`reason\` are one line each (evidence at most ${PLANNED_EVIDENCE_CHARS} characters).`;
}
