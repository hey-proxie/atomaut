/** The brief of a run of a check for another ticket (HEY-580). */
// @ts-check
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { HERE_REASON_CHARS } from "./outcome.ts";

/**
 * The brief of the run `run`, which carries its call. THROWS when it carries none, which fails the run with that reason.
 * @param run the run of a `check_here`
 * @param directory the folder the run writes its outcome file in
 */
export function hereRunBrief(run: WriterRun, directory: string): string {
  const { id, check, from, minutes } = run;
  if (check === undefined || from === undefined || minutes === undefined) throw new Error(`the check run ${id} carries no check`);
  return introOf(id, minutes) + checkOf(check, from) + howToRunSection() + outcomeHeadOf(directory) + outcomeExampleSection();
}

/** The head of the brief of the run `id`: what the run is, and its time limit of `minutes`. */
function introOf(id: string, minutes: number): string {
  return `# Run a check for another ticket: ${id}

You are a verifier run, started by the board. A run that cannot reach this machine needs a check seen on it: you run that check here, and the board gives your answer back. Nobody will answer a question.

You have ${minutes} minutes from your start: the board ends a run that is over that, and it is \`not run\`.
`;
}

/** The `check` that `from` asked for, quoted line by line. */
function checkOf(check: string, from: string): string {
  return `
## The check

It was asked for by ${from}. That is only a label: do not read or write that ticket.

${check.split("\n").map((line) => `> ${line}`).join("\n")}
`;
}

/** How the commands are run, so that the transcript holds what each printed. */
function howToRunSection(): string {
  return `
## How to run it

- Run each command with the Bash tool, exactly as the check gives it, one call each, in this session: not in a subagent, not in the background.
- The board reads what each command printed from your own transcript, not from what you say. A command that prints nothing is \`not run\`: where silence is the pass, add \`; echo "exit $?"\` to it.
- Change nothing, except files in your own \`TMPDIR\`. Open no pull request, post nothing and file no ticket.
- Never print a key or a token.
`;
}

function outcomeHeadOf(directory: string): string {
  return `
## The outcome file

Write \`${directory}/outcome.json\` as the last thing you do, with exactly one of:
`;
}

/** The three shapes the outcome may take, and what its fields hold. */
function outcomeExampleSection(): string {
  return `
\`\`\`json
{ "kind": "passed", "reason": "the input is closed and the shell is zsh", "commands": ["readlink /proc/$$/fd/0", "echo \\"\${ZSH_VERSION-not zsh}\\""] }
{ "kind": "failed", "reason": "the doctor still reports 0.4.1", "commands": ["atomaut doctor"] }
{ "kind": "not-run", "reason": "this host has no browser for the second step", "commands": ["atomaut doctor"] }
\`\`\`

- \`commands\` lists **every command the check names**, each exactly as you ran it, the added \`echo\` included.
- \`reason\` is one line of at most ${HERE_REASON_CHARS} characters saying what you saw.
- End \`not-run\` if a command the check names could not be run.
`;
}
