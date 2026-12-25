/**
 * Runs the body's CI reports, the leak check and the verify stamp a ready pull request needs, before anything is sent.
 */
import { EXIT_NOTHING_SENT } from "./exit-codes.ts";
import { flagAfter } from "./invocation-args.ts";
import { acceptanceSourceOf, runCiBodyReports } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { runAcceptanceCommand } from "../acceptance-commands/suite-and-checkout-commands.ts";
import { sectionsTextOf } from "../specs/acceptance-file.ts";
import { leakRefusalReason } from "../lib/leak-patterns.ts";
import { VERIFY_STATE, verifyRefusalLine } from "../specs/verify-stamp.ts";
import type { VerifyReading } from "../specs/verify-stamp.types.ts";

/**
 * THE CHECK -- every report CI's acceptance job runs over a body (`CI_BODY_REPORTS`: Acceptance, Closes, `Mutation:`,
 * `## Measured`), through the SAME `runCiBodyReports` the CLI entry calls, so the two cannot be spelled apart again
 * (#3209: a body passed here and went red in CI on `MUTATION: MISSING`). `ok: false` means refuse; `lines` is
 * exactly what the CI acceptance job itself would print for this body.
 * It imports the CI reports rather than re-deriving them: a second implementation of the check would drift from CI and pass a body here that fails there.
 * The leak check runs before any command, because the Acceptance is run for real and a body worth refusing for a leak is not worth running; it covers the acceptance file's text too, since that file is what runs when the pull request adds one.
 *
 * `diff` is what `mutationRecordReport` needs and the only thing a body check reads from the tree. A caller that has
 * none gets `UNCHECKED`, which is loud and not a refusal, exactly as CI treats a diff it could not read.
 * @param body
 * #4123: `rowLabels` is the reader of a closed row's labels, for the `Class:` line a defect row's pull request owes; a caller with none gets
 * `CLASS: NOT CHECKED`, printed. ADR 0044: `readFile` reads the acceptance file the diff adds, from the head's tree (the working directory, by default).
 * A ticket-mode run passes `reports`, CI's list with its `closes` report replaced for the ticket (A11-74); absent, it is CI's list.
 * @param [deps]
 * @param deps.run the function
 * @param deps.diff `diff` is what `mutationRecordReport` needs and the only thing a body check reads from the tree.
 * @param deps.rowLabels the rowLabels
 * @param deps.readFile the function
 * @param deps.reports the list
 */
export function checkBody(body: string, { run = runForReal, diff = { ok: false, why: "no diff was handed to checkBody" }, rowLabels, readFile, reports }: {
    run?: (command: string) => number; diff?: import("../acceptance-commands/acceptance-report-and-closure.ts").DiffReading;
    rowLabels?: import("../acceptance-commands/acceptance-report-and-closure.ts").BodyReportInput["rowLabels"]; readFile?: (path: string) => string;
    reports?: import("../acceptance-commands/acceptance-report-and-closure.ts").BodyReport[];
} = {}): { ok: boolean; lines: string[]; } {
  const input = { body, run, diff, rowLabels, readFile };
  const acceptance = acceptanceSourceOf(input);
  const leak = leakRefusalReason(body) ?? leakRefusalReason(sectionsTextOf(acceptance) ?? "");
  if (leak) return { ok: false, lines: [leak] };
  return runCiBodyReports({ ...input, acceptance }, reports);
}

/**
 * Runs a command FOR REAL, through the SAME `runAcceptanceCommand` CI's `main` calls (#859: in the worktree this process was started in, a
 * leading `cd` into the primary checkout run there instead) -- this is the injectable execution seam `acceptanceReport` was built to take, not
 * a second parser: nothing here interprets the body or classifies a command, it only runs the ones the real parser already decided are runnable.
 * #1578: with `acceptanceEnv`'s `PATH`.
 * @param command the Acceptance command, as the parser read it
 */
export function runForReal(command: string): number {
  return runAcceptanceCommand(command, { env: acceptanceEnv(process.env) });
}

/**
 * #1578: THE ACCEPTANCE'S OWN `PATH`, and only the Acceptance's.
 *
 * pr-open's `gh pr create`/`gh pr edit` and its head read resolve `gh` from the process `PATH`, and until this
 * the Acceptance child inherited that same `PATH`. So a refusing `gh` shim first on `PATH` refused pr-open's own
 * create, and with no shim a tracker-reaching test ran against the real `gh` inside pr-open, where nothing could
 * count its calls (#1576). `A11Y_ACCEPTANCE_PATH` is prepended to the CHILD's `PATH` alone:
 *
 *     A11Y_ACCEPTANCE_PATH="$SHIM_DIR" node packages/agent-org/src/pulls/pr-open.ts create --draft --body-file body.md ...
 *
 * runs the Acceptance against the shim's `gh` while pr-open's own calls keep the real one. Unset or empty, the
 * child's environment is the process's, unchanged.
 * @param env the process environment
 */
export function acceptanceEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const prefix = env.A11Y_ACCEPTANCE_PATH;
  if (!prefix) return env;
  return { ...env, PATH: env.PATH ? `${prefix}:${env.PATH}` : prefix };
}

/**
 * #3215: A READY pull request is opened only on a green verify stamp for this head and this body; a DRAFT opens without one, because it is
 * where CI starts and work is shared, and refusing it would put the cost on the one step that cannot be re-run cheaply. `edit` opens nothing.
 * A project that declares no verify script is not refused, and the line says so by name (`verify-stamp.ts`). WIRED IN THE ENTRY BLOCK like
 * `rowBody`: the tests call `main` directly, and in CI's plain clone a refusal inside it would refuse them. `null` is "go on".
 * It runs after the body reports, which are all that a draft is refused for.
 * @param deps the operation, the args, the body the stamp is read for, the stamp reader and the output seams
 * @param deps.mode the operation, `create` or `edit`
 * @param deps.rest the args handed to `gh pr <mode>`
 * @param deps.body the body the verify stamp is read for
 * @param deps.verifyStamp reads the verify stamp for a body
 * @param deps.out prints a note
 * @param deps.err prints a refusal
 */
export function verifyStampStep({ mode, rest, body, verifyStamp, out, err }: { mode: string; rest: string[]; body: string; verifyStamp?: (body: string) => VerifyReading; out: (line: string) => void; err: (line: string) => void; }): number | null {
  if (mode !== "create" || rest.includes("--draft") || !verifyStamp) return null;
  const reading = verifyStamp(body);
  if (reading.state === VERIFY_STATE.NO_VERIFY) {
    out(`pr-open: no verify declared for ${reading.project} -- a ready pull request is not checked against a verify stamp here.\n`);
    return null;
  }
  if (reading.state === VERIFY_STATE.GREEN) return null;
  err(`${verifyRefusalLine(reading, { bodyFile: flagAfter(rest, "--body-file") })}\n`);
  return EXIT_NOTHING_SENT;
}
