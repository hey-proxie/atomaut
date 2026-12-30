/**
 * One command line of a section: classified, run or refused, and the line the report prints for it.
 */
import type { CommandRunner } from "../acceptance-report-and-closure.types.ts";
import { type Classification,doesNeedToken } from "../command-classes-and-declarations.ts";
import { stripTrailingCommentary } from "../suite-and-checkout-commands/pr-body-section-reading/command-text.ts";
import { runsTheWholeSuite, testFilesRunBy } from "../suite-and-checkout-commands/suite-test-file-population.ts";
import { classifyCommand, testFileArgumentsResolve } from "./command-line-checks.ts";
import type { FileArgumentRefusal } from "./command-line-checks.types.ts";
import type { CommandResult, LineRunOptions } from "./command-line-run.types.ts";

/**
 * Runs one command and produces its report line and pass/fail, shared by `Acceptance:` (success is exit 0) and `Refutation:` (success is any non-zero exit), so the classification and the file-argument check cannot drift between the two.
 * The truncated `executable` is used only for classification and execution, so the report keeps the text the author wrote.
 * A declared hand-run is its own line shape: REFUSED reads as nobody's problem, while this line says a human owes a run. It counts only under `Acceptance:`, since the declaration is a claim about those commands alone; honouring it under `Refutation:` would turn an unrelated refutation into a human's claimed run.
 * A whole-suite command names no file, so refusing it means the PR declared no acceptance this job can act on; reporting that as a pass would make "verified" mean "unexamined". The message names the fix, since a refusal a reader cannot follow gets routed around.
 * A `prose` line is a failure, not a refusal: it was never a command, and that fault needs a different fix.
 * The file arguments are checked before running, since a glob that matches nothing has an exit code that cannot be trusted. A glob matching nothing counts as executed: it is a failure of the line, not a capability this job lacks.
 * An unparseable line was never attempted, so it is REFUSED and not RAN; `ok` stays true because this check cannot tell whether the line is good.
 * A `Refutation:` command that exits 0 is the failure that matters, since the guard was never shown to bite.
 * @param command the command line as the PR body wrote it
 * @param run runs one command and returns its exit code
 * @param options the section's prefix and pass test, the job's capabilities, and the hand-run declaration
 * @param options.prefix which section the line belongs to
 * @param options.isPass whether an exit code counts as a pass
 * @param options.commandExists whether a token is an executable
 * @param options.capabilities the job's capabilities
 * @param options.handRun the body's `Hand-run:` declaration for the section, or null
 */
export function runOneCommand(command: string, run: CommandRunner, options: LineRunOptions): CommandResult {
  const executable = stripTrailingCommentary(command);
  const classification = classifyCommand(executable, { commandExists: options.commandExists, capabilities: options.capabilities, section: options.prefix });
  if (options.handRun && isRefusedHandRun(options, executable, classification)) return refusedHandRunResult(options.prefix, command, options.handRun);
  if (classification.verdict === "refused") return runsTheWholeSuite(executable) ? wholeSuiteRefusal(options.prefix, command, classification.reason) : refusedLine(options.prefix, command, classification.reason);
  if (classification.verdict === "prose") return { executed: false, line: `${options.prefix}: "${command}" ${classification.reason}`, ok: false };
  return runAllowedCommand(command, run, options);
}

function isRefusedHandRun(options: LineRunOptions, executable: string, classification: Classification): boolean {
  return options.prefix === "ACCEPTANCE" && classification.verdict === "refused" && !options.capabilities?.token && doesNeedToken(executable);
}

function refusedHandRunResult(prefix: "ACCEPTANCE" | "REFUTATION", command: string, handRun: string): CommandResult {
  return { executed: false, handRun: true, ok: true,
    line: `${prefix}: NOT RUN ${command} -> declared hand-run: ${handRun}. This job has no credential `
      + "and did not attempt it; nothing here verified this command. Paste the run into the PR body "
      + "under a `## Hand-run output` heading -- #2118: a body that declares a hand-run and pastes "
      + "nothing is now REFUSED, because the declaration alone is a claim with no evidence behind it." };
}

function wholeSuiteRefusal(prefix: "ACCEPTANCE" | "REFUTATION", command: string, reason: string): CommandResult {
  return { executed: false, line: `${prefix}: REFUSED ${command} -> ${reason}\n`
    + "  Name the files this change is verified by. This job has no token and no corpus, and it runs "
    + "commands taken from a PR body, so it cannot run the whole suite -- a PR whose author cannot "
    + "name a file that verifies it has no acceptance.", ok: false };
}

function refusedLine(prefix: "ACCEPTANCE" | "REFUTATION", command: string, reason: string): CommandResult {
  return { executed: false, line: `${prefix}: REFUSED ${command} -> ${reason}`, ok: true };
}

/** Said beside a failed test only, since a test that calls `gh` for real fails here with an error that does not name this job as the cause. */
const NO_LOGIN_HINT = ". If the output above says `gh` needs a login: this job has none, on purpose, because it runs commands taken from a pull request. Give the test a `gh` of its own, first on PATH.";

function runAllowedCommand(command: string, run: CommandRunner, options: LineRunOptions): CommandResult {
  const executable = stripTrailingCommentary(command);
  const fileCheck = testFileArgumentsResolve(executable);
  if (!fileCheck.ok) return unresolvedFileResult(options.prefix, command, fileCheck);
  const code = run(executable);
  const passed = options.isPass(code);
  const verb = options.prefix === "ACCEPTANCE" ? (passed ? "pass" : "fail") : (passed ? "refused" : "fail (did not refuse)");
  const hint = passed || options.capabilities?.token !== false || testFilesRunBy(executable).length === 0 ? "" : NO_LOGIN_HINT;
  return { executed: true, line: `${options.prefix}: RAN ${command} -> ${verb} (exit ${code})${hint}`, ok: passed };
}

function unresolvedFileResult(prefix: "ACCEPTANCE" | "REFUTATION", command: string, fileCheck: FileArgumentRefusal): CommandResult {
  if ("unparseable" in fileCheck) {
    return { executed: false, ok: true,
      line: `${prefix}: REFUSED ${command} -> cannot check this line: it contains ${fileCheck.unparseable}, `
        + "so the arguments to `tsx --test` are not this command's argv" };
  }
  return { executed: true, line: `${prefix}: RAN ${command} -> fail (matched no file: ${fileCheck.missing.join(", ")})`, ok: false };
}
