/** The report of the `Mutation:` commands a body declares, run and printed for a body that will be sent. */
import { extractMutationSection } from "../../acceptance-commands/acceptance-report-and-closure/mutation-measured-and-first-flow-records.ts";
import type { CommandRunner, LineWriter, MutationReport, MutationVerdict } from "../pr-open.types.ts";

const MUTATE_COMMAND = /^p?npm run mutate(?:\s|$)/;

/**
 * #2307's mutation report, printed for a body that will be SENT. 
 * @param body the pull request body
 * @param runMutation runs one `Mutation:` command and returns its exit code
 * @param out prints one line
 */
export function printMutationReport(body: string, runMutation: CommandRunner, out: LineWriter) {
  for (const line of mutationReport(body, runMutation).lines) out(`${line}\n`);
}

/**
 * #2307: RUN THE `Mutation:` COMMAND THE AUTHOR DECLARED, AND WARN WHEN THE GUARD DOES NOT BITE. Part b of `ceo`'s
 * 2026-09-24 ruling on #2305, after 11 of 46 first-review refusals were tests that pass without testing their claim.
 *
 * WARNING, NEVER REFUSAL -- the ruling, and the reason is `mutation-check.mjs`'s own stated limit: it sees a
 * nonzero exit and not WHY, so a refusal on its reading would be wrong often enough to teach authors to
 * `gh pr create` around this wrapper. `ok` is therefore not a field here.
 *
 * WHY THE CI JOB STILL DOES NOT RUN IT. `acceptance-commands.ts` scopes itself to `Acceptance:` because a
 * mutation edits a real file and a shared runner must not; here the file is the AUTHOR's, in the author's
 * tree, so that objection does not apply.
 *
 * ONLY `pnpm run mutate` LINES RUN. The template calls `Mutation:` a RECORD, so most of what sits under it is
 * prose, and the section reader hands back every line as a "command". Nothing else in that section is gated
 * the way `Acceptance:` is, so nothing else in it is executed. The author names the mutation, as `reviewer.md`
 * already asks the reviewer to; no mutant is generated here.
 * @param body the pull request body
 * @param run runs one command and returns its exit code
 */
function mutationReport(body: string, run: CommandRunner): MutationReport {
  const section = extractMutationSection(body);
  if (section.kind !== "commands") return { lines: [], warned: false };
  const verdicts = section.commands.filter((command) => MUTATE_COMMAND.test(command))
    .map((command) => mutationVerdict(command, run(command)));
  return { lines: verdicts.map((v) => v.line), warned: verdicts.some((v) => v.warned) };
}

/**
 * #2307: what `packages/guards/src/mutation-check.mjs` means by each exit code, said as the line an author reads
 * beside the Acceptance result. Only `0` is not a warning -- and even that one says what it cannot know, because
 * the tool "observes a nonzero exit, not WHY": a mutation that broke the build reports the same red.
 * @param command the `pnpm run mutate` line the author declared
 * @param code the exit code `mutate` returned
 */
function mutationVerdict(command: string, code: number): MutationVerdict {
  const named = `\`${command}\``;
  if (code === 0) {
    return { warned: false, line: `MUTATION: ${named} -> the guard bites (exit 0). That means the suite went red, `
      + "not that it went red for the reason you mutated: read its output above." };
  }
  return { warned: true, line: `MUTATION: WARNING -- ${named} -> ${guardExitMeaning(code)} Nothing is refused (ceo, #2305).` };
}

function guardExitMeaning(code: number): string {
  return {
    1: "THE GUARD DID NOT BITE (exit 1): the code was broken and the test still passed. Suspect the guard "
      + "before the code.",
    2: "mutate refused before mutating (exit 2), so this says nothing either way about the guard.",
    3: "THE RESTORE FAILED (exit 3): the file on disk is not what it was. Restore it by hand before "
      + "pushing anything.",
  }[code] ?? `exit ${code} is not one of mutate's four codes, so nothing was learned about the guard.`;
}
