import type { RequiredContexts, RowsRun } from "../../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RefusedRunFailure } from "../../index.types.ts";
import { parsedOrNull } from "./parsed-or-null.ts";
import type { Attempt, BranchAnswer, BranchRuleAnswer, ClassicProtection, RequiredContextsRequest, RequiredSource, RequiredSourceRequest } from "./required-contexts.types.ts";

/**
 * `branches/main`, NOT `branches/main/protection` (#2331). The protection endpoints are repository-ADMIN only, and the gate runs as an account with `permissions.admin: false`, so they 404'd on every tick for four
 * days (#2106). `branches/main` needs only `pull` and carries the same list.
 */
const BRANCH_ENDPOINT = "branches/main";

/**
 * WHERE THE REQUIRED CHECKS ARE NOW (#5020). On 2026-10-11 classic branch protection was deleted on every repo and each `merge-queue-main` ruleset took over `required_status_checks`, so `BRANCH_ENDPOINT`'s
 * `protection` object answers `{"enabled": false, "contexts": []}` -- a read that "works" and lists nothing. `rules/branches/main` lists every rule that applies to the branch whichever ruleset it comes from, and
 * needs only `pull`. One page is enough: a branch carries a handful of rules, far under the page size.
 */
const RULES_ENDPOINT = "rules/branches/main";

/**
 * The union of the contexts of every `required_status_checks` rule in a `rules/branches/main` answer, or `null`. Filtered HERE and not by a `--jq`, so the rule shapes a branch really carries (`pull_request`,
 * `deletion`, `merge_queue`, ...) are exercised by tests rather than by a jq string nobody runs.
 * @param rules the answer of `rules/branches/main`, as GitHub gave it
 */
function rulesetContexts(rules: unknown): unknown {
  if (!Array.isArray(rules)) return null;
  const listed: (BranchRuleAnswer | null)[] = rules;
  return listed
    .filter((rule) => rule?.type === "required_status_checks")
    .flatMap((rule) => rule?.parameters?.required_status_checks ?? [])
    .map((check) => check?.context);
}

/**
 * The two facts of a `branches/main` answer the gate uses: whether `main` is protected at all (`false` is a trunk fact worth escalating) and the classic list. Quoted in the report instead of the whole body, which carries a commit.
 * @param branch the answer of `branches/main`, as GitHub gave it
 */
function classicProtection(branch: unknown): ClassicProtection | null {
  if (!isBranchAnswer(branch)) return null;
  return { protected: branch.protected, contexts: branch.protection?.required_status_checks?.contexts };
}

/** Whether `branch` is an object, as the answer of `branches/main` is. */
const isBranchAnswer = (branch: unknown): branch is BranchAnswer => branch !== null && typeof branch === "object";

/** How much of an unusable answer is worth echoing before it becomes the noise it is reporting. */
const ECHOED_ANSWER_CHARS = 200;

/** The places the required checks may be listed, in the order they are asked. */
const REQUIRED_SOURCES: RequiredSource[] = [
  { path: RULES_ENDPOINT, names: rulesetContexts },
  { path: BRANCH_ENDPOINT, names: (branch) => classicProtection(branch)?.contexts, shown: classicProtection },
];

/**
 * THE ONE READER OF "WHICH CHECKS CAN BLOCK A MERGE ON `main`" (#5020), so no caller carries its own copy of the classic-only read, which goes blind when classic protection is deleted.
 *
 * RULESETS FIRST, CLASSIC ONLY WHEN THE RULESET SOURCE GIVES NOTHING: a repository the rulesets do not cover (or a refused read of them) still answers from `branches/main`'s classic list. Neither -> `null`, which is
 * still UNKNOWN and still fails open at every caller -- never `[]`, which would read as "nothing blocks".
 *
 * `repo` is `owner/name`, or `gh`'s own `{owner}/{repo}` placeholder (the gate's default) which resolves from the working directory. Never throws: a refusal becomes part of `diagnosis`.
 * @param request the executor and the repository to read
 * @param request.run the executor that runs `gh`
 * @param request.repo the repository, as `owner/name`, or the `{owner}/{repo}` placeholder
 */
export function readRequiredContexts({ run, repo: repository = "{owner}/{repo}" }: RequiredContextsRequest): RequiredContexts {
  const reports: string[] = [];
  for (const source of REQUIRED_SOURCES) {
    const names = namesOfSource(source, { run, repo: repository, reports });
    if (names) return { contexts: names };
  }
  return { contexts: null, diagnosis: `${reports.join("; ")}.` };
}

/**
 * The usable names `source` gives for `repo`, read by `run`; when it gives none, `null`, and what it said goes onto `reports`.
 * The two sources differ only in path and parse, so they share this one call site, which the gh-call ratchet counts.
 * @param source the place the required checks may be listed
 * @param request the executor, the repository and the list of what each source said
 * @param request.run the executor that runs `gh`
 * @param request.repo the repository, as `owner/name`
 * @param request.reports the list that collects what a source said when it gives no names
 */
function namesOfSource(source: RequiredSource, { run, repo: repository, reports }: RequiredSourceRequest): string[] | null {
  const endpoint = `repos/${repository}/${source.path}`;
  const read = attempt(run, ["api", endpoint]);
  const parsed = read.answer === undefined ? null : parsedOrNull(read.answer);
  const names = usableNames(source.names(parsed));
  if (!names) reports.push(describeAttempt(endpoint, read, source.shown?.(parsed)));
  return names;
}

/**
 * One source's contribution to the "CANNOT READ" report; `shown` replaces the raw answer where one is smaller.
 * @param endpoint the REST path that was read
 * @param read what the read answered, or how it was refused
 * @param shown the smaller form of the answer, when the source has one
 */
function describeAttempt(endpoint: string, read: Attempt, shown?: unknown): string {
  if (read.refusal !== undefined) return `\`gh api ${endpoint}\` was REFUSED (${read.refusal})`;
  const answer = shown === undefined || shown === null ? read.answer : JSON.stringify(shown);
  return `\`gh api ${endpoint}\` answered, but with no usable list of contexts: ${quoted(answer)}`;
}

/**
 * The answer itself, bounded: a diagnostic that pastes a 32MB body into the tick log replaces a silent failure with an unreadable one.
 * @param text the answer as it came
 */
function quoted(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > ECHOED_ANSWER_CHARS ? `${trimmed.slice(0, ECHOED_ANSWER_CHARS)}... (${trimmed.length} chars)` : trimmed;
}

/**
 * A non-empty list of names, or `null`: an empty required set is "could not read", never "nothing blocks".
 * @param value what a source gave for the names
 */
function usableNames(value: unknown): string[] | null {
  const isMalformedList = !Array.isArray(value) || value.length === 0 || value.some((v) => !(typeof v === "string" && v));
  if (isMalformedList) return null;
  return [...new Set<string>(value)];
}

/**
 * Reads `args` through `run`, keeping a refusal apart from the answer: a refusal says nothing about whether `main` is protected, so it is never read as if it did.
 * @param run the executor that runs `gh`
 * @param commandArguments the `gh` arguments to read with
 */
function attempt(run: RowsRun, commandArguments: string[]): Attempt {
  try {
    return { answer: run(commandArguments) };
  } catch (error) {
    return { refusal: String((error as RefusedRunFailure | undefined)?.message ?? error).split("\n", 1)[0].trim() };
  }
}
