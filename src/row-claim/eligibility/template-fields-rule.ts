// @ts-check
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { runsTheWholeSuite } from "../../acceptance-commands/suite-and-checkout-commands/suite-test-file-population.ts";
import { gh, lookup } from "../../merge-guard/lookups.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { hasTemplateField } from "../../region-paths/labeled-section.ts";
import { regionCoversIn, splitRegionEntry } from "../../region-paths/region-entries.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import type { CommandCorrection, IssueBodyLookupOptions } from "./template-fields-rule.types.ts";

/** The three fields the issue template requires, in the order they appear in the form. */
export const REQUIRED_FIELDS = ["Region", "Acceptance", "Open-check"];

/**
 * Refuses an Acceptance section that names the whole suite, which the acceptance job cannot run: it has no token and no corpus, and it runs commands taken from the body.
 * A row's acceptance is written before anybody knows which job will run it, so it must name the files the change is verified by, not the command a developer would type.
 * It is asked at filing, the same question pr-open asks, while the filer still has the context.
 * runsTheWholeSuite and extractAcceptanceSection are shared with PR time, so one command string gets one answer in both places; a second parser would drift.
 * Only the command-shape half lifts here, since the capability and requirement checks read a PR body and a job, which do not exist at filing.
 * It fails by missing rather than guessing: runsTheWholeSuite recognises four package.json script names, so another spelling of the whole suite reads as nothing to check.
 * @param body the issue body, whose Acceptance section is read
 * @param tool the CLI to name in the refusal
 */
export function wholeSuiteAcceptanceReason(body: string, tool: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands") return null;
  const whole = section.commands.filter((command) => runsTheWholeSuite(command));
  if (whole.length === 0) return null;
  return `${tool}: REFUSING -- the Acceptance section names ${whole.map((c) => `\`${c}\``).join(", ")}, `
    + "and the job that runs a PR body's acceptance commands has no corpus, so the whole suite cannot "
    + "complete there. Name the test files this change is verified by instead. A row's acceptance is "
    + "written before anybody knows which job will run it, which is why it has to name files rather than "
    + "the command a developer would type -- and `pr-open` will refuse the same string later, when it "
    + "costs a rewrite by somebody with less context than you have now.";
}

/** The one config that carries agent-org's `node:test` shim: `package.json`'s `test` passes it, and no other file names it. */
const ATOMAUT_RSTEST_CONFIG = "scripts/rstest/rstest.config.ts";
/** The repository key a Region entry carries for agent-org (`agent-org:src/x.ts`), and the last segment of its checkout's path. */
const ATOMAUT_KEY = "agent-org";
/** `rstest run`, whichever launcher precedes it (`pnpm exec`, the package runner, a bare `rstest`). */
const RSTEST_RUN = /\brstest\s+run\b/g;
/** A `cd <dir>`, the dir bare or quoted; what a command's working directory is, for as far as a string can say. */
const CD_TARGET = /\bcd\s+("[^"]+"|'[^']+'|[^\s;&|'"]+)/g;
/** A config flag as rstest reads it, `--config x`, `--config=x` or `-c x`, in the part of one command line after `rstest run`. */
const CONFIG_FLAG = /(?:^|\s)(?:--config|-c)(?:[=\s]|$)/;

/**
 * Refuses an Acceptance that runs `rstest run` against agent-org without a config, which can never pass: the node:test shim lives only in that config, and a bare run prints "No test suites found" for every test file there.
 * The row text is merge-blocking and its claim hash covers it, so a worker cannot amend it under its own claim.
 * It is asked at filing, like wholeSuiteAcceptanceReason, while the filer still has the context.
 * The repository is read from a `cd` before the run, else from the Region's `agent-org:` key; another repository's directory is not checked, since its config is unknown.
 * The test is for no config flag at all: a config naming a missing file is refused elsewhere, and a second reader of the same token would drift.
 * Only row files are checked: claiming does not read it, so an open row is not shelved, while `row-file --promote=` refuses it.
 * @param body the issue body, whose Acceptance section is read
 * @param tool the CLI to name in the refusal
 */
export function bareRstestRunReason(body: string, tool: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands") return null;
  const region = declaredRegionFiles(body, { rootFiles: new Set() }) ?? [];
  const corrected = section.commands.flatMap((command) => correctionOf(command, region) ?? []);
  if (corrected.length === 0) return null;
  return bareRstestRunRefusal(tool, corrected);
}

function bareRstestRunRefusal(tool: string, corrected: CommandCorrection[]): string {
  return `${tool}: REFUSING -- the Acceptance section runs \`rstest run\` against atomaut without \`--config ${ATOMAUT_RSTEST_CONFIG}\`: `
    + corrected.map(({ command }) => `\`${command}\``).join(", ")
    + `. The \`node:test\` shim lives only in that config (\`package.json\`'s \`test\` passes it), so the bare form prints "No test suites found" `
    + "for every test file there and the row can never pass; a worker cannot amend a row under its own claim, so the literal command would "
    + "stay unrunnable. Write the corrected command instead: "
    + corrected.map(({ fixed }) => `\`${fixed}\``).join(", ")
    + ". (Nothing was filed.)";
}

/**
 * The corrected command for the first `rstest run` in it that needs agent-org's config, or null when none does.
 * @param command the acceptance command
 * @param region the row's Region entries
 */
function correctionOf(command: string, region: string[]): CommandCorrection | null {
  for (const run of command.matchAll(RSTEST_RUN)) {
    const fixed = withConfig(command, run, region);
    if (fixed !== null) return { command, fixed };
  }
  return null;
}

/**
 * The command with the config flag added after `run`, one of its `rstest run`s, or null when that one has a config or runs elsewhere than agent-org by `region`.
 * @param command the acceptance command
 * @param run the `rstest run` match in it, to add the flag after
 * @param region the row's Region entries
 */
function withConfig(command: string, run: RegExpExecArray, region: string[]): string | null {
  const at = run.index ?? 0;
  const end = at + run[0].length;
  const rest = command.slice(end).split(/&&|\|\||[;|]/, 1)[0];
  if (CONFIG_FLAG.test(rest) || !(cdIsAgentOrg(command, at) ?? isRegionAgentOrg(command, region))) return null;
  return `${command.slice(0, end)} --config ${ATOMAUT_RSTEST_CONFIG}${command.slice(end)}`;
}

/**
 * Whether the row's own Region puts the command in agent-org. The `atomaut:` key is the row saying so, and it is read two ways:
 * a test file the command names that an `atomaut:` entry covers, or a Region every entry of which is `atomaut:`.
 * A Region of both repositories whose command names no file is not read: either could be where it runs.
 * @param command the acceptance command, whose test files are named
 * @param region the Region's entries, keys kept
 */
function isRegionAgentOrg(command: string, region: string[]): boolean {
  const files = command.split(/[\s'"]+/).filter((token) => /\.test\.m?ts$/.test(token));
  if (files.some((file) => region.some((entry) => regionCoversIn(entry, ATOMAUT_KEY, file)))) return true;
  return region.length > 0 && region.every((entry) => splitRegionEntry(entry).key === ATOMAUT_KEY);
}

/**
 * Whether this command runs from agent-org's checkout: `true`, `false`, or `null` for "the string does not say".
 * A `cd` before the `rstest run` decides, and only by the directory's own name. A worktree (`cd ../wt-775`) names neither repository, so it is
 * `false`: the rule stays silent rather than guess, which is how every refusal in this file fails.
 * @param command the acceptance command
 * @param at where `rstest run` starts in it
 */
function cdIsAgentOrg(command: string, at: number): boolean | null {
  const targets = command.slice(0, at).matchAll(CD_TARGET).toArray();
  const last = targets.at(-1)?.[1];
  if (last === undefined) return null;
  const directory = last.replaceAll(/^["']|["']$/g, "").replace(/\/+$/, "");
  return directory.split("/").at(-1) === ATOMAUT_KEY;
}

/**
 * The refusal reason for `sessionEligibilityReason`, or `null` when the row is complete. Each missing field is named, since the row's writer needs to know which of the three to add.
 * It is asked at claiming, not filing: filing stays `gh issue create`, and the Open-check matters when a session is about to spend a day on the row.
 * @param body the issue body
 * @param issueNumber the row's issue number, for the refusal
 */
export function templateFieldsReason(body: string, issueNumber: number): string | null {
  const missing = missingTemplateFields(body);
  if (missing.length === 0) return null;
  return `#${issueNumber} is missing ${missing.join(", ")} -- the issue template requires all three `
    + "(Region, Acceptance, Open-check) but the web form that enforces that does not apply to a row filed "
    + "with `gh issue create`. Add the missing section(s) as a `## <Field>` heading with real content "
    + "under it, then claim again.";
}

/**
 * The verdict, pure: every required field this body does NOT state a non-empty value for, in `REQUIRED_FIELDS` order. `[]` means the row is complete.
 * The issue form's required fields apply only in the web UI, and rows filed with `gh issue create` bypass the form, so the body is checked here.
 * @param body the issue body
 */
export function missingTemplateFields(body: string): string[] {
  return REQUIRED_FIELDS.filter((field) => !hasTemplateField(body, field));
}

/**
 * This row's own body, read fresh: `null` on a failed lookup or a response with no `body` key at all.
 * The `"body" in parsed` check matters: a genuinely empty body is a real fact, every field missing, while a response with no `body` key was asked the wrong question. Reading it as `""` would refuse every claim.
 * It asks for body and labels in the same argv as the other claim read, so one `gh issue view` serves both; the labels are ignored here.
 * @param issueNumber the row's issue number
 * @param deps the lookup's runner and tracker, both optional
 * @param deps.run the runner the read goes through, `gh` by default
 * @param deps.repo the tracker the row lives in, as the project's declaration names it, the first by default
 */
export function lookupIssueBody(issueNumber: number, { run = gh, repo: repository = REPO }: IssueBodyLookupOptions = {}): string | null {
  return lookup(() => {
    const parsed = rows().bodyAndLabelsOf({ repo: repository, number: issueNumber, run });
    if (!("body" in parsed)) throw new Error("response carried no body field");
    return parsed.body ?? "";
  });
}
