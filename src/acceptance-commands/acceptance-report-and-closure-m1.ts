/**
 * Split out of `src/acceptance-commands/acceptance-report-and-closure.ts` so every part stays within 500 lines (max-lines burndown, module 13 declarations).,Moved: MEASURED_HEADING, allHandRunReport, anyCommandUsesHistory, classifyCommand, extractRefutationSection, missingHandRunOutputLine, namedFileRequirements, proseFirstToken, runOneCommand, runSectionCommands, testFileArgumentsResolve, unmetCommandClosureRequirements, unparseableConstruct. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CORPUS_PATTERNS, FLEET_LAB_PATTERNS, FULL_CAPABILITIES, MUTATE_PATTERN, SHELL_BLOCK_KEYWORDS,
  UNVERIFIABLE_BUILTINS, commandExists, deriveClosureRequirements, firstRealToken, isFile,
  needsToken, stripLeadingCd, testFileRequirements, tokenRefusal, type Classification,
  type JobCapabilities, type Section, unmetClosureRequirements,
} from "./command-classes-and-declarations.ts";
import {
  commandTable, extractSection, leadingCdTarget, namedTestFiles, operationalScriptEntries,
  runsTheWholeSuite, stripTrailingCommentary, testFilesRunBy, tsxTestFileArgs, type CommandTable,
  unmetCommandRequirements,
} from "./suite-and-checkout-commands.ts";

/**
 * Runs every command in a `{ kind: "commands" }` section and reports each line, folding failures into
 * `ok`. Split out of `acceptanceReport` purely to keep that function's complexity within this repo's
 * ESLint budget -- the Acceptance and Refutation branches were one algorithm with a different `isPass`,
 * duplicated as two loops.
 */
export function runSectionCommands(commands: string[], run: (command: string) => number, options: {
        prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
        commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
        handRun?: string | null; handRunEvidence?: string | null;
    }): { lines: string[]; ok: boolean; } {
  const results = commands.map((command) => runOneCommand(command, run, options));
  const lines = results.map((result) => result.line);
  const ran = results.filter((result) => result.executed).length;
  const handRun = results.filter((result) => result.handRun).length;
  let ok = results.every((result) => result.ok);
  // #2099: THE ONE CASE THE BRANCH BELOW WAS WRONG ABOUT, AND ONLY IT. That comment's stated assumption --
  // "an Acceptance section has no such case: every refusal there is a capability this job lacks" -- is
  // still true of `token`; what it missed is that a row CAN now say a human holds the credential and will
  // run it, which is a fourth thing a section can honestly report.
  //
  // EVERY COMMAND, never merely one. If a declared hand-run could silence this beside an undeclared
  // fleet refusal, the declaration becomes the line people add to turn a red check green -- the exact
  // failure `History: full` is kept a warning to avoid. A fleet refusal next to it keeps the section red,
  // as today.
  //
  // `ok` STAYS TRUE ONLY WHEN THE RUN IS PASTED -- #2118 closed the half #2099 left open. The trade this
  // comment used to describe was between a check that is green and loud and a row that is unmergeable
  // (#2084 is the live case), and it took the first: the line below says NOT RUN and says nothing was
  // verified, "the PR carries the pasted run, and a reviewer reads both". NOTHING REQUIRED THE PASTED RUN
  // TO EXIST. `Hand-run:` is the one positive claim on this path -- `Acceptance: none -- <reason>` says
  // nothing was run, while this says a human DID run something -- and it was the only one nothing checked.
  // The trade survives intact: a declared, EVIDENCED hand-run is still green and loud and still merges.
  const isAllHandRun = options.prefix === "ACCEPTANCE" && commands.length > 0 && ran === 0 && handRun === commands.length;
  if (isAllHandRun) return allHandRunReport({ lines, ok }, options);
  // A SECTION THAT EXECUTED NOTHING IS NOT A SECTION THAT PASSED. This is `evidence:check`'s
  // examined-nothing shape (`2 compared: 2 same` on a 48-case sample) in the acceptance job: every
  // command REFUSED, no command RAN, and the job concluding success.
  //
  // MEASURED, 2026-09-09: 55 of the 145 PRs merged that day had an acceptance job that executed no
  // command, almost all of them `tsx --test packages/lab/src/packaging/<x>.test.ts` refused for `token`
  // -- the tracker and pipeline tooling, which is exactly the code everything else now relies on. Three
  // were found by the PM re-running the declared commands at the merge commit by hand; the shape is
  // generic to the closure walk, not to those three.
  //
  // A REFUSED LINE PASSES ONLY BESIDE A RAN LINE. Refusing one named file while another actually runs is
  // a legitimate partial answer; refusing every one of them is no answer at all.
  // ACCEPTANCE ONLY, and the boundary is #516's rather than a convenience. `Refutation:` is optional and
  // this repo's own rule tells authors to declare `pnpm run mutate` there, which the classifier refuses BY
  // DESIGN -- mutate's exit 0 means the guard BITES and `Refutation:` reads success as non-zero, so
  // running it would invert the verdict. Failing a section for executing nothing when the tree told the
  // author to write exactly that would refuse the body its own rule asks for. An Acceptance section has
  // no such case: every refusal there is a capability this job lacks.
  if (options.prefix === "ACCEPTANCE" && commands.length > 0 && ran === 0) {
    lines.push(`${options.prefix}: EXECUTED NOTHING -- every command above was refused, so this job `
      + "verified nothing and must not report success. Declare at least one command this job can "
      + "actually run: it has no token, no fleet and no corpus, and it runs commands taken from a PR "
      + "body. A refusal beside a command that RAN is a partial answer; a refusal beside no command at "
      + "all is the absence of one.");
    ok = false;
  }
  return { lines, ok };
}

function allHandRunReport({ lines, ok }: { lines: string[]; ok: boolean; },
  { prefix, handRunEvidence }: { prefix: "ACCEPTANCE" | "REFUTATION"; handRunEvidence?: string | null; }): { lines: string[]; ok: boolean; } {
  const loud = [...lines, `${prefix}: NOTHING RAN HERE -- every command above is a declared hand-run, so `
    + "this job verified NOTHING and is not claiming otherwise. The verdict is the output pasted into "
    + "the PR body by whoever holds the credential, read by a human; this line is not a pass."];
  if (handRunEvidence) return { lines: loud, ok };
  return { lines: [...loud, missingHandRunOutputLine(prefix)], ok: false };
}

/**
 * Runs one command and produces its report line and pass/fail -- shared between `Acceptance:` (success is
 * exit 0) and `Refutation:` (success is any NON-zero exit, #438), so classification and the file-argument
 * check cannot drift between the two the way a second, independently-written parser would risk.
 */
function runOneCommand(command: string, run: (command: string) => number, { prefix, isPass, commandExists: exists, capabilities, handRun }: {
        prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
        commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
        handRun?: string | null;
    }): { line: string; ok: boolean; executed: boolean; handRun?: boolean; } {
  // #658: truncate for CLASSIFICATION AND EXECUTION only. `command` itself is never reassigned, so every
  // reported line below still shows the ORIGINAL text an author wrote, even on the RAN branch (where
  // "executable" and "command" can now legitimately differ) -- seeing exactly what was written next to
  // what actually ran is what makes this line something a reader can act on, per #655's own rule.
  const executable = stripTrailingCommentary(command);
  const classification = classifyCommand(executable, { commandExists: exists, capabilities, section: prefix });
  // #2099: A DECLARED HAND-RUN IS ITS OWN LINE SHAPE -- not RAN, not REFUSED, not prose. `REFUSED` reads
  // as "not this job's to run and nobody's problem"; this line says a human owes a run and names who and
  // why, which is the whole content of the declaration. `branch-protection.test.ts`'s opt-in live read
  // already prints exactly this word for the identical situation (a check nothing here performed), so the
  // reader meets one vocabulary rather than two.
  //
  // ACCEPTANCE ONLY, and the boundary is what the declaration SAYS rather than a convenience
  // (reviewer-2's blocker on #2105). `handRunAcceptanceReason` reads `extractAcceptanceSection` alone, so
  // `Hand-run:` is a claim about the Acceptance commands and nothing else -- the filer was never asked
  // about the Refutation ones, and nobody promised to run them by hand. Honouring it under `Refutation:`
  // would let one line in the body convert an unrelated `gh` refutation into `NOT RUN ... declared
  // hand-run`, attributing to a human a run they never declared. `Refutation:` keeps its own verdict
  // semantics: a `gh` line there is REFUSED for `token`, exactly as before this row.
  const isRefusedHandRun = prefix === "ACCEPTANCE" && handRun && classification.verdict === "refused"
    && !capabilities?.token && needsToken(executable);
  if (isRefusedHandRun) {
    return { executed: false, handRun: true, ok: true,
      line: `${prefix}: NOT RUN ${command} -> declared hand-run: ${handRun}. This job has no credential `
        + "and did not attempt it; nothing here verified this command. Paste the run into the PR body "
        + "under a `## Hand-run output` heading -- #2118: a body that declares a hand-run and pastes "
        + "nothing is now REFUSED, because the declaration alone is a claim with no evidence behind it." };
  }
  if (classification.verdict === "refused") {
    // A WHOLE-SUITE COMMAND IS THE ONE REFUSAL THAT FAILS. Every other REFUSED is a legitimate "not this
    // job's to run": the author named a file, and this job cannot run that particular file. `pnpm test`
    // names nothing -- so a refusal of it means the PR has declared no acceptance this job can act on at
    // all, and reporting that as a pass is how "verified" comes to mean "unexamined" (ceo, 2026-09-09).
    // The message names the fix rather than the state, because a refusal a reader cannot follow is one
    // they route around.
    if (runsTheWholeSuite(executable)) {
      return { executed: false, line: `${prefix}: REFUSED ${command} -> ${classification.reason}\n`
        + "  Name the files this change is verified by. This job has no token and no corpus, and it runs "
        + "commands taken from a PR body, so it cannot run the whole suite -- a PR whose author cannot "
        + "name a file that verifies it has no acceptance.", ok: false };
    }
    return { executed: false, line: `${prefix}: REFUSED ${command} -> ${classification.reason}`, ok: true };
  }
  // #446: A THIRD, DISTINCT LINE SHAPE -- neither RAN nor REFUSED, so it cannot be mistaken for either.
  // Unlike REFUSED (`ok: true`, a legitimate "not this job's to run"), this IS a failure: the line made a
  // claim the PR body cannot support, and CLAUDE.md's own rule applies -- two different faults ("your
  // command failed" and "that line was never a command") must not print the same word, because they need
  // opposite fixes. Never run -- there is nothing honest a line that was never a command could report by
  // being executed anyway.
  if (classification.verdict === "prose") {
    return { executed: false, line: `${prefix}: "${command}" ${classification.reason}`, ok: false };
  }
  // CHECKED BEFORE RUNNING, never inferred from the exit code -- an unresolved test file/glob is
  // exactly the shape whose exit code cannot be trusted (#353's fifth hazard). Failing this here means
  // the real command never runs at all: there is nothing honest it could report.
  const fileCheck = testFileArgumentsResolve(executable);
  if (!fileCheck.ok) {
    // `executed: true`: the command was ATTEMPTED and answered. A glob matching nothing is a real
    // failure of this line, not a capability this job lacks -- the section examined something and found
    // it wanting, which is the opposite of examining nothing.
    // #728: AN UNPARSEABLE LINE IS `REFUSED`, NOT `RAN`. The command was never attempted, so saying
    // `RAN ... -> fail` is the same false confidence as the message this row replaced, one level up:
    // it reports a verdict about a command that did not execute. `ok: true` because the line may be
    // perfectly good -- this check cannot tell, and failing a PR for containing a pipe is a behaviour
    // this row did not ask for. The section still reports having executed nothing, which is the honest
    // answer and is what stops it reading as a pass.
    if ("unparseable" in fileCheck) {
      return { executed: false, ok: true,
        line: `${prefix}: REFUSED ${command} -> cannot check this line: it contains ${fileCheck.unparseable}, `
          + "so the arguments to `tsx --test` are not this command's argv" };
    }
    return { executed: true,
      line: `${prefix}: RAN ${command} -> fail (matched no file: ${fileCheck.missing.join(", ")})`, ok: false };
  }
  const code = run(executable);
  const passed = isPass(code);
  const verb = prefix === "ACCEPTANCE"
    ? (passed ? "pass" : "fail")
    // #438's own point: a Refutation: command that exits 0 is the FAILURE that matters -- the guard was
    // never shown to bite. "fail" here, not "pass", is what makes that absence loud instead of quiet.
    : (passed ? "refused" : "fail (did not refuse)");
  return { executed: true, line: `${prefix}: RAN ${command} -> ${verb} (exit ${code})`, ok: passed };
}

/**
 * DOES A `tsx --test` COMMAND'S FILE/GLOB ARGUMENT ACTUALLY MATCH ANYTHING? -- #353's fifth hazard, found
 * on #350 an hour before this shipped: `pnpm exec tsx --test "packages/lab/src/packaging/nothing-matches-*"`
 * exits 0 with NO diagnostic at all when the pattern matches nothing, and a typo'd path MIXED with one
 * real file exits 0 too -- so "the command exited 0" is not proof the tests it claims to run ever ran.
 * Checked BEFORE running, never inferred from the exit code, because the exit code is exactly the thing
 * this hazard makes unreliable.
 *
 * Scoped to `tsx --test` specifically (never generalised to "any command with a path-shaped argument"):
 * that is the concrete, measured defect, and treating every argument to every command as a file path
 * would produce false refusals on the many acceptance commands that take URLs, flags, or option values
 * that merely look like paths.
 *
 * #419: A TRAILING `# comment` IS NOT A FILE ARGUMENT. Bash itself already treats an unquoted `#` as
 * starting a comment, so `pnpm exec tsx --test foo.test.ts  # 2/2, pass` runs perfectly for real -- but this
 * check tokenised the whole line and read `#`, `2/2` and `pass` as file arguments nothing on disk could
 * ever match. Stripped for TOKEN EXTRACTION only, never from the command that actually runs: bash was
 * always going to ignore it, so removing it here only makes this check agree with what execution already
 * does.
 */
export function testFileArgumentsResolve(command: string): { ok: true; } | { ok: false; missing: string[]; } | { ok: false; unparseable: string; } {
  if (!/\btsx\s+--test\b/.test(command)) return { ok: true };
  // #728: WHAT THIS CANNOT PARSE, IT MUST NOT MAKE CLAIMS ABOUT.
  //
  // `tsxTestFileArgs` splits the WHOLE line on whitespace, so on
  // `node packages/guards/src/tree-wide-guards.mjs | xargs pnpm exec tsx --test` it reported
  // `matched no file: node, |, xargs` -- a claim about the filesystem, and a false one. `|` is not a
  // filename at all, and a reader following that message goes looking for missing test files.
  //
  // #419 closed the BACKTICK form of this and the pipe form was never considered. The refusal is right;
  // the assertion about what it checked is the defect -- the same class as `row-reachability` reporting
  // a Region-scoped search as a whole-tree one (#719).
  // #3596: ASKED OF THE STRIPPED LINE. #3026 declared a leading `cd <dir> &&` legitimate and `tsxTestFileArgs`
  // strips it, but this asked about the whole line, so the `&&` it had just allowed was the construct it
  // refused -- on every row written in the shape the engineer brief prescribes. A SECOND `&&` still is one.
  const construct = unparseableConstruct(stripLeadingCd(command));
  if (construct) return { ok: false, unparseable: construct };
  // The arguments are relative to the `cd` target, so they are looked up THERE: a file that exists only
  // relative to this process is not the file the command runs.
  const base = leadingCdTarget(command) ?? process.cwd();
  const missing = tsxTestFileArgs(command).filter((pattern) => {
    if (/[*?[{]/.test(pattern)) {
      try {
        return globSync(pattern, { cwd: base }).length === 0;
      } catch {
        return true;
      }
    }
    return !existsSync(resolve(base, pattern));
  });
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

/**
 * #728: the shell construct that makes a line's `tsx --test` arguments something other than this
 * command's argv, or null when there is none.
 *
 * NAMED RATHER THAN COUNTED, because the message has to be followable: "it contains a pipe" sends the
 * reader to the right character, where "cannot parse" sends them to re-read the whole line.
 *
 * Deliberately NOT a shell parser. This is the list of constructs that relocate the arguments, and
 * anything outside it is still tokenised as before -- a guard that refuses what it does not recognise
 * would refuse every ordinary command the moment someone added a new flag.
 */
function unparseableConstruct(command: string): string | null {
  const withoutTrailingComment = command.replace(/(?:^|\s)#.*$/, "");
  for (const [pattern, name] of ([
    [/\|\|/, "a `||`"],
    [/&&/, "an `&&`"],
    [/\|/, "a pipe"],
    [/\$\(|`/, "a subshell"],
    [/[<>]/, "a redirection"],
    [/;/, "a `;`"],
  ] as [RegExp, string][])) if (pattern.test(withoutTrailingComment)) return name;
  return null;
}

/**
 * Pure. Never executes anything -- just decides whether this command is this job's to run.
 *
 * #446: A THIRD VERDICT, "prose", for a line that was never a command at all -- either its first token
 * resolves to no executable anywhere (`"full suite green, 3306 pass 0 fail"` -> no `full`), or it resolves
 * to one of a small set of builtins whose exit code can never verify anything (`echo`, `true`, `:`, `test`,
 * `time`, `[`). Checked AFTER the existing fleet/lab/corpus refusals, deliberately: `pnpm run fleet:deploy`
 * has a perfectly real executable (`pnpm`) as its first token, and must still be REFUSED for the reason
 * already named there, not reclassified as prose for having a valid executable.
 *
 * `commandExists` IS INJECTABLE (`deps.commandExists`), defaulting to the real, subprocess-free `$PATH`
 * check above -- so a test can assert on a specific token resolving or not without depending on what
 * happens to be installed on whichever machine runs the suite.
 *
 * #510: `capabilities` defaults to `FULL_CAPABILITIES` -- every existing caller that never mentions the
 * new parameter keeps behaving exactly as before, because nothing is unmet against a job that can do
 * everything. `main()` passes the REAL job's capabilities; a test passes whatever it wants to exercise.
 *
 * #516: `section` IS OPTIONAL AND DEFAULTS TO `undefined` -- naming `mutate` is perfectly valid on an
 * `Acceptance:` line, where success-is-exit-0 already agrees with `mutate`'s own contract; the inversion
 * (see `MUTATE_PATTERN`'s own comment) exists only under `Refutation:`. Checked FIRST, alongside the
 * fleet/lab/corpus refusals and with the identical verdict (`"refused"`, `ok: true`) -- #516's own stated
 * acceptance is that this is the SAME mechanism, a new pattern in the seam that already refuses a command
 * this job cannot honestly interpret, not a new one. `UNNEGATED` only: `! pnpm run mutate ...` already
 * un-inverts the exit code at the shell level, so it is left alone -- refusing it too would be enforcing
 * an opinion about the rejected #386/#440 idiom rather than catching the actual collision.
 */
export function classifyCommand(command: string,
  { commandExists: exists = commandExists, capabilities = FULL_CAPABILITIES, section, commands }: {
      commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
      section?: "ACCEPTANCE" | "REFUTATION"; commands?: CommandTable | null;
  } = {}): Classification {
  if (section === "REFUTATION" && MUTATE_PATTERN.test(command) && !/^!\s/.test(command.trim())) {
    return { verdict: "refused",
      reason: "inverts the Refutation: verdict -- mutate's exit 0 means the guard BITES, but Refutation: "
        + "reads success as any NON-ZERO exit (#438), so a guard that did NOT bite (exit 1) would read as "
        + "REFUSED, the passing state. Paste mutate's real output under an unparsed heading instead "
        + "(#504), or move this line to Acceptance: if exit-0-is-good is genuinely what you mean" };
  }
  for (const [pattern, reason] of [...FLEET_LAB_PATTERNS, ...CORPUS_PATTERNS]) {
    if (pattern.test(command)) return { verdict: "refused", reason };
  }
  // #2099: THE FOURTH CAPABILITY, CHECKED THE WAY THE OTHER THREE ARE. A bare `gh ...` line classified
  // `runnable`, so the job RAN it and it died on the missing credential -- the job knows it has no token
  // and the classifier never asked. Beside the fleet/lab/corpus patterns because it is the same kind of
  // fact: a command this job cannot honestly attempt, refused by name rather than by exit code.
  //
  // GUARDED BY `capabilities.token`, for #510's reason: `FULL_CAPABILITIES` is the default, so every
  // caller that never mentions capabilities keeps classifying `gh` exactly as before.
  const noToken = tokenRefusal(command, capabilities, section);
  if (noToken) return noToken;
  // #621: CLOSURE-DERIVED, CHECKED FIRST -- whatever the header says. `board-style.test.ts` has no
  // `// requires:` header at all and is refused here regardless; a file that DOES declare one correctly
  // is refused here too, on the identical evidence, so declaring honestly never changes which branch a
  // command takes -- only whether the message happens to also match a hand-written comma list.
  const [firstUnmetClosure] = unmetCommandClosureRequirements(command, capabilities, commands);
  if (firstUnmetClosure) {
    return { verdict: "refused",
      reason: `needs \`${firstUnmetClosure.requirement}\`, which this job does not have -- `
        + firstUnmetClosure.message };
  }
  const [firstUnmet] = unmetCommandRequirements(command, capabilities);
  if (firstUnmet) {
    return { verdict: "refused",
      reason: `needs \`${firstUnmet.requirement}\`, which this job does not have -- declared by `
        + firstUnmet.files.join(", ") };
  }
  const token = firstRealToken(command);
  if (!token) {
    return { verdict: "prose", reason: "is not a command (the line is empty)" };
  }
  return proseFirstToken(token, exists) ?? { verdict: "runnable" };
}

/**
 * The #621 counterpart to `unmetCommandRequirements` above -- CLOSURE-DERIVED rather than header-declared,
 * so it catches `board-style.test.ts` (no `// requires:` header at all) the same way it catches a file
 * that declared one honestly. Checked FIRST in `classifyCommand`, because a header that under-declares is
 * itself a refusal (#621's own framing): whatever the header says, the closure is what actually runs.
 *
 * #2724: `operationalScriptEntries` joins `testFilesRunBy` here, and ONLY here -- an operational script
 * carries no `// requires:` header for `unmetCommandRequirements` to read, so widening that one too would
 * add a population it can never say anything about.
 *
 *
 * @param command the acceptance line whose run's closure is checked
 * @param capabilities the job's capabilities the closure's file requirements are judged against
 * @param [commands] the tool's command table, for an `atomaut <command>` script body
 */
export function unmetCommandClosureRequirements(command: string, capabilities: JobCapabilities, commands: CommandTable | null = commandTable()): { requirement: string; message: string; }[] {
  const out: { requirement: string; message: string; }[] = [];
  for (const fileArg of [...testFilesRunBy(command), ...operationalScriptEntries(command, commands)]) {
    out.push(...namedFileRequirements(fileArg, capabilities));
    // SHORT-CIRCUIT ON THE FIRST, and only for the whole-suite case: `classifyCommand` prints one
    // refusal, and walking ~700 files' import closures to collect the other 699 is time spent producing
    // a message nobody reads. A named command still reports every one of the few files it names.
    if (out.length > 0 && runsTheWholeSuite(command)) break;
  }
  return out;
}

function namedFileRequirements(fileArg: string, capabilities: JobCapabilities): ReturnType<typeof unmetClosureRequirements> {
  return !/[*?[{]/.test(fileArg) && isFile(fileArg) ? unmetClosureRequirements(fileArg, capabilities) : [];
}

/**
 * #446/#2178: WHY A LINE'S FIRST TOKEN CANNOT BE A CHECK, or null when it can -- split out of
 * `classifyCommand`, which had reached the complexity ceiling with the shell-keyword reason added.
 */
function proseFirstToken(token: string, exists: (token: string) => boolean): Classification | null {
  const bareToken = token.replace(/^['"]|['"]$/g, "");
  if (UNVERIFIABLE_BUILTINS.has(bareToken)) {
    return { verdict: "prose",
      reason: `cannot verify anything -- \`${bareToken}\`'s exit code says nothing about whether the `
        + "claim in this line is true" };
  }
  if (SHELL_BLOCK_KEYWORDS.has(bareToken)) {
    return { verdict: "prose",
      reason: `starts a shell block: \`${bareToken}\` is a shell keyword, not an executable, so this line is an `
        + "incomplete command on its own -- an Acceptance line is read one command at a time, and a block "
        + "spanning lines is not joined. Put it in a script, or in one `bash -c '...'` line" };
  }
  if (!exists(token)) {
    return { verdict: "prose", reason: `is not a command (no executable "${token}")` };
  }
  return null;
}

/**
 * #2118: THE REFUSAL, AND IT SAYS WHAT IT CHECKED AND WHAT IT DID NOT -- in that order, because a reader
 * who takes only the first sentence must not come away believing more was verified than was.
 *
 * FOLLOWABLE (#1116): it names the exact heading to add, not merely the state it found. A refusal whose
 * remedy the author has to infer is one they route around -- and the route around this one is to delete
 * the `Hand-run:` line, which costs the row the declaration that made it honest.
 */
function missingHandRunOutputLine(prefix: "ACCEPTANCE" | "REFUTATION"): string {
  return `${prefix}: NO HAND-RUN OUTPUT -- every command above is a declared hand-run and this body `
    + "pastes no output, so the only thing asserting the run happened is the line declaring that it "
    + "should. Add a `## Hand-run output` heading (or a `**Hand-run output:**` line) and paste under it "
    + "what you ran and what it printed.\n"
    + "  WHAT THIS CHECKED: that such a section exists and is not empty -- that a human wrote something "
    + "there. WHAT IT DID NOT CHECK: whether that text is this command's output. Nothing in this job "
    + "holds the credential, so nothing here can re-run the command and compare; a human reads it.";
}

/**
 * #438: A GUARD CAN ONLY BE SHOWN TO BITE BY A COMMAND WHOSE SUCCESS IS A NON-ZERO EXIT, and
 * `acceptanceReport` hardcoded `passed = code === 0` -- so a PR demonstrating a refusal (the guard
 * correctly refusing a known-bad input) was reported as this job's own failure for doing exactly what it
 * set out to prove. Optional, unlike `Acceptance:` -- most PRs never refuse anything, so its absence is
 * not a MISSING verdict, it just means there is nothing more to run.
 */
export function extractRefutationSection(body: string | null | undefined): Section {
  return extractSection("Refutation", body);
}

/**
 * Does ANY real test file named across `commands` (whatever its runner -- #2221) actually declare
 * `// requires: history`? #497's own stated boundary: "a PR carrying `History: full` and no historical fixture is asking for something it
 * does not use -- worth a warning, not a refusal, since the cost is only time." So this is checked
 * independent of `unmetCommandRequirements` (which asks whether a declared requirement is SATISFIED, not
 * whether the declaration exists at all) -- a file naming `requires: history` always counts as "used" here,
 * whether or not `capabilities.history` happens to be true.
 *
 * #621: ALSO true when the CLOSURE reaches `history` with no header at all -- a file whose `// requires:`
 * header omits `history` but whose real dependency needs it is exactly the shape this whole row exists
 * to stop reading as "unused." Checked via `deriveClosureRequirements` directly, not `capabilities`: this
 * question is "does the command use it," never "does the job have it."
 */
export function anyCommandUsesHistory(commands: string[]): boolean {
  return commands.some((command) => {
    return namedTestFiles(command).some((fileArg) => {
      if (/[*?[{]/.test(fileArg) || !isFile(fileArg)) return false;
      if (testFileRequirements(readFileSync(fileArg, "utf8")).includes("history")) return true;
      return deriveClosureRequirements(fileArg).some((hit) => hit.requirement === "history");
    });
  });
}

// #2308: A NUMBER IN A PR BODY SITS UNDER A `## Measured` SECTION, WITH ITS COMMAND AND THE OUTPUT IT PRINTED.
// Part c of `ceo`'s 2026-09-24 ruling on #2305: 7 of 46 first-review refusals were a count or population claim
// ("25 merged pull requests", "every package.json is 0.0.0") that was not true at the head under review.
//
// SCOPED TO A DECLARED SECTION, DELIBERATELY. A machine cannot find "the numbers" in prose, and a scan that
// guessed would refuse honest bodies and miss dishonest ones. So the author who cites a measured figure
// declares `## Measured`, and THIS reads what the declaration holds. The ABSENCE of the section is not a
// refusal -- it is the reviewer's cue that the body claims no measurement.
//
// THE HEADING FORM ONLY, and outside HTML comments. `extractLabeledSection` also accepts a bare
// `Measured:` line, and prose like "Measured: 25 PRs" is exactly the claim this exists to catch, not a
// declaration of the section -- while the template's own guidance comment names the heading and must
// not count as one.
//
// THE SHAPE is `row-file.ts`'s Open-check rule (`hasAdjacentTranscript`, #1174): a fenced block with a
// command line and, directly under it, a line it printed. That helper is copied rather than imported
// because `row-file.ts` drags the board and claim machinery into a job that must stay a plain parser.
// A copy can drift; the tests below pin the shapes this side accepts.
//
// WHAT THIS CANNOT DO, as #1174 says of its own: it cannot tell a pasted run from an invented adjacent
// pair. It removes the defect that happened -- a figure with no run beside it -- and certifies no more.
export const MEASURED_HEADING = /^\s*#{1,6}\s*Measured\s*(?:[:\u2014\u2013-].*)?$/i;
