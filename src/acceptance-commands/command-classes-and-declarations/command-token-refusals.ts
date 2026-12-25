/**
 * The first real word of a command, and whether a command needs a GitHub credential or a fleet this job lacks, with the capabilities a body grants.
 */
import { type JobCapabilities, type Classification } from "./result-and-capability.types.ts";
import { HISTORY_FULL_PATTERN } from "./body-declaration-lines.ts";

/**
 * A leading `VAR=value` assignment is not the command, so the executable check must look past it, or real commands would misclassify as prose.
 */
export const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;

/**
 * The `token` refusal for a command, or null when this job can honestly attempt it. It is extracted from `classifyCommand`, which sits at the complexity gate.
 * @param command the command line
 * @param capabilities what this job can do
 * @param section the section the command was read from
 */
export function tokenRefusal(command: string, capabilities: JobCapabilities, section?: "ACCEPTANCE" | "REFUTATION"): Classification | null {
  if (capabilities.token || !doesNeedToken(command)) return null;
  return { verdict: "refused", reason: noTokenReason(command, section) };
}

/**
 * Does this command need a GitHub credential to be anything but an error? It judges the command string alone. It compares the first real token, never a substring, since `gh` inside a path or a branch name is not the command. A script that spawns `gh` deeper is the closure walk's question.
 * @param command the command line
 */
export function doesNeedToken(command: string): boolean {
  const token = firstRealToken(command);
  return token !== undefined && token.replaceAll(/^['"]|['"]$/g, "") === "gh";
}

/**
 * The first token that could plausibly be the command, skipping a leading `cd <dir> &&` and any leading `VAR=value` assignments. `cd` is skipped because its exit code proves nothing and the command after the `&&` is what runs.
 * @param command the command line
 */
export function firstRealToken(command: string): string | undefined {
  const tokens = stripLeadingCd(command).trim().split(/\s+/).filter(Boolean);
  return tokens.find((token) => !ENV_ASSIGNMENT.test(token));
}

/**
 * The one wording for "this command needs a credential this job does not have". The remedy depends on the section, because `Hand-run:` speaks for the Acceptance commands alone, and offering it under `Refutation:` would name a way out that does not work.
 * @param command the command line
 * @param section the section the command was read from
 */
function noTokenReason(command: string, section?: "ACCEPTANCE" | "REFUTATION") {
  const remedy = section === "REFUTATION"
    ? "A `Hand-run:` declaration does NOT cover this line -- it speaks for the Acceptance commands only. "
      + "Paste the run's real output under an unparsed heading (#504), or move the line to `Acceptance:` "
      + "and declare it there"
    : "Run it by hand and declare it: a `Hand-run: <who runs it and why>` line in the body makes this "
      + "line report `NOT RUN` naming your reason, instead of dying on a missing credential";
  return `needs \`token\`, which this job does not have -- \`${firstRealToken(command)}\` authenticates `
    + "against GitHub, and the `acceptance` job is given no credential at all because it alone executes "
    + `commands taken from an untrusted PR body. ${remedy}`;
}

/**
 * What this acceptance job can offer a test that names a requirement. `token` and `fleet` are fixed facts about the job, and `history` is the one thing a PR body can change. `corpus` is always false, since `runs/` is gitignored and a GitHub-hosted runner never has one.
 * @param body the PR body, or null
 */
export function jobCapabilities(body: string | null | undefined): JobCapabilities {
  return { history: hasFullHistoryDeclaration(body), token: false, fleet: false, corpus: false };
}

/**
 * Does the PR body ask for this run's checkout to carry full history? A PR carrying the line with no historical fixture pays only time, never a wrong verdict, which is why that asymmetry is deliberate.
 * @param body the PR body, or null
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a value callers pass, and a default parameter would leave it as null rather than reading it as ""
export function hasFullHistoryDeclaration(body: string | null | undefined): boolean {
  return HISTORY_FULL_PATTERN.test(body ?? "");
}

/**
 * The one shape the org's rows use to run a test from another checkout. Its directory is an argument to `cd`, never to the runner.
 */
export const LEADING_CD = /^\s*cd\s+(?:"([^"]*)"|'([^']*)'|([^\s&;|]+))\s*&&\s*/;

/**
 * Without this, the `cd` target would be read as a test file, and a directory that exists would reach `readFileSync` and throw.
 * @param command the command line
 */
export function stripLeadingCd(command: string): string {
  return command.replace(LEADING_CD, "");
}
