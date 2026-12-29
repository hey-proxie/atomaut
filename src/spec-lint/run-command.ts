/**
 * The `run:` field of a `spec` block: one command, that parses, whose programs are on PATH and that names the tests.
 */
import { quoteAfter } from "./spec-block-parser.ts";
import type { SpecMap } from "./spec-block-parser.types.ts";
import { finding, isMap,REPO_PREFIX } from "./spec-findings.ts";
import type { SpecLintReport } from "./spec-findings.types.ts";

const SHELL_BUILTINS = new Set(["cd", "export", "set", "test", "[", "true", "false", "exit", "source", ".", "echo", "pushd", "popd", "unset", "time"]);
const MAX_SHELL_NESTING = 2;

const SHELL_C = /^(?:ba)?sh\s+-c\s+(['"])([\s\S]*)\1$/;

export function checkRun(spec: SpecMap, report: SpecLintReport): void {
  const run = spec.run;
  if (typeof run !== "string" || run.trim() === "") {
    report.findings.push(finding("run", "missing", "`run:` is required: the ONE command that runs the tests"));
    return;
  }
  checkRunIsOneCommand(run, report);
  checkExecutables(run, report);
  checkRunNamesTests(spec, run, report);
}

function checkRunIsOneCommand(run: string, report: SpecLintReport): void {
  if (run.trim().includes("\n")) report.findings.push(finding("run", "run-not-executable", "`run:` is ONE command; this one spans lines"));
  const parses = report.deps.shellParses(run);
  if (parses === false) report.findings.push(finding("run", "run-not-executable", "`run:` does not parse as a shell command"));
  else if (parses === null) report.unchecked.push(finding("run", "run-not-executable", "`run:` could not be parse-checked: no shell answered"));
}

function checkExecutables(run: string, report: SpecLintReport): void {
  const executables = new Set(executablesOf(run));
  for (const name of executables) {
    const found = report.deps.onPath(name);
    if (found === false) report.findings.push(finding("run", "run-not-executable", `\`${name}\` is not an executable on this machine's PATH`));
    else if (found === null) report.unchecked.push(finding("run", "run-not-executable", `\`${name}\` could not be looked up`));
  }
}

function checkRunNamesTests(spec: SpecMap, run: string, report: SpecLintReport): void {
  const tests = isMap(spec.tests) ? spec.tests.path : null;
  const named = typeof tests === "string" ? tests.replace(REPO_PREFIX, "") : "";
  if (named !== "" && !run.includes(named)) {
    report.findings.push(finding("run", "run-misses-tests", `\`run:\` never names \`${named}\`, so passing it proves nothing about those tests`));
  }
}

/**
 * The executables a command line starts: every segment's first word after `VAR=value` prefixes, and the inside of `bash -c '...'`. Builtins are not executables.
 *
 * @param command the command line
 * @param depth how many `bash -c` wrappers deep this call is, starting at 0
 */
export function executablesOf(command: string, depth = 0): string[] {
  return segmentsOf(command).flatMap((segment) => {
    const words = segment.split(/\s+/).filter((word) => !/^\w+=/.test(word));
    const name = (words[0] ?? "").replace(/^\(+/, "");
    const inner = SHELL_C.exec(words.join(" "));
    const nested = inner !== null && depth < MAX_SHELL_NESTING ? executablesOf(inner[2], depth + 1) : [];
    return [...(name === "" || SHELL_BUILTINS.has(name) ? [] : [name]), ...nested];
  });
}

/**
 * The command split at the `&&`, `||`, `;`, `|` and newlines that are not inside a quote.
 *
 * @param command the command line
 */
function segmentsOf(command: string): string[] {
  const pieces = [""];
  let quote = "";
  for (let index = 0; index < command.length; index += 1) {
    quote = quoteAfter(quote, command[index]);
    if (quote === "" && operatorWidthAt(command, index) > 0) {
      pieces.push("");
      index += operatorWidthAt(command, index) - 1;
    } else pieces[pieces.length - 1] += command[index];
  }
  return nonBlankTrimmed(pieces);
}

function nonBlankTrimmed(pieces: string[]): string[] {
  return pieces.map((segment) => segment.trim()).filter((segment) => segment !== "");
}

function operatorWidthAt(command: string, index: number): number {
  return /^(?:&&|\|\||;|\||\n)/.exec(command.slice(index))?.[0].length ?? 0;
}
