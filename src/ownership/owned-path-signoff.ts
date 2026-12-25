#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check a PR touching a corpus-invalidating path named the facts its own body must state
/**
 * Usage: node packages/agent-org/src/ownership/owned-path-signoff.ts --diff=<file of changed paths> --body=<file with the PR body>
 *
 * No CODEOWNERS review stands in for this check: every agent session pushes as one account, so no pull request here can be approved by its author, and a human approval
 * would have caught none of the failures these paths have had, each of which looked correct at the diff. With `require_code_owner_reviews` armed on `main`, adding a CODEOWNERS
 * file would block every pull request touching these paths.
 * The acceptance-commands import is type-only, since a value import would load a cycle with the gate.
 */
import { readFileSync } from "node:fs";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { isAcceptancePath } from "../specs/acceptance-file.ts";
import { isBrokenRed } from "../pulls/red-pr.ts";
import type { OrgSideVerdict } from "../specs/acceptance-commands.types.ts";

const EXIT = { SIGNED: 0, REFUSED: 1, CANNOT_ASK: 2 };
const REPO = HOME_CHECKOUT;

/**
 * The flag in the project's `.agent-org/decisions.json` that turns the outside shadow on; setting it `false` reverts. The caller reads the switches with `readSwitches`
 * (absent means off) and hands them in.
 */
export const OUTSIDE_OWNED_PATHS_FLAG = "outside.ownedPaths";
export const outsideOwnedPathsOn = (switches: Readonly<Record<string, unknown>> | null | undefined): boolean => switches?.[OUTSIDE_OWNED_PATHS_FLAG] === true;

/**
 * The project's `ownedPaths` job's verdict on a head, read off the pull request's check rollup already narrowed to the newest run per name: `pass` on SUCCESS, `fail` when `isBrokenRed`
 *  says the check is red, and `null` for everything else (absent, running, skipped for a prose-only body edit, cancelled), which the comparison reads as not-compared, never as agreement.
 * `fail` is `isBrokenRed`'s to decide, asked of this one check alone.
 *
 * @param rollup the pull request's check rollup
 */
export function ownedPathsJobOf(rollup: { name?: string; conclusion?: string | null; }[] | null | undefined): "pass" | "fail" | null {
  const run = (rollup ?? []).find((check) => /(^|[\s/])ownedPaths$/.test(String(check?.name ?? "")));
  if (run === undefined) return null;
  if (isBrokenRed({ statusCheckRollup: [run] })) return "fail";
  return String(run.conclusion ?? "").toUpperCase() === "SUCCESS" ? "pass" : null;
}

/**
 * The org-side verdict of ONE pull request's owned-path sign-off: {@link signoffVerdict} over the payload's `files` and `body`. `eligible` is INJECTED (`orgSideAcceptanceEligibility`
 * bound), so an outside pull request is `not-run` BEFORE `facts` is called: it meets no sign-off request. A file list shorter than `changedFiles`, a body that is not text, and facts that
 * cannot be read are `not-run` (the check could not ask), never `pass`. Its diff is the payload's `files`, so the diff itself needs no checkout.
 *
 * @param pr the pull request payload
 * @param given the eligibility rule and the facts to sign off against
 * @param given.eligible says whether the pull request is asked of the org side at all
 * @param given.facts the owned paths and facts, read from the home checkout by default
 */
export function ownedPathsVerdict(pr: any, { eligible, facts = () => loadFacts() }: {
  eligible: (pr: any) => { eligible: true; } | { eligible: false; reason: string; };
  facts?: () => { owned: string[]; facts: { id: string; states: string[]; }[]; } | null;
}): OrgSideVerdict {
  const refused = eligible(pr);
  if (!refused.eligible) return { kind: "not-run", head: null, lines: [], why: `owned-path sign-off not asked on the org side: ${refused.reason}` };
  const head = headOf(pr);
  if (head === null) return notRunVerdict(head, "the pull request's head was not read");
  const unread = unreadPayloadWhy(pr);
  if (unread !== null) return notRunVerdict(head, unread);
  return orgSideVerdictOf(signoffVerdict({ changed: pr.files.map((file: any) => String(file.path)), body: pr.body, facts: facts() }), head);
}

const notRunVerdict = (head: string | null, why: string): OrgSideVerdict => ({ kind: "not-run", head, lines: [], why: `owned-path sign-off not run: ${why}` });

/**
 * The pull request's head OID when the payload names a non-empty one, else `null`.
 * @param pr the pull request payload
 */
function headOf(pr: any): string | null {
  return typeof pr?.headRefOid === "string" && pr.headRefOid !== "" ? pr.headRefOid : null;
}

/**
 * The reason the payload cannot be read, when it cannot: the body that is not text, the file list that is not a list of paths,
 * and the list the payload says is cut short. `null` when every field the sign-off reads is there.
 * @param pr the pull request payload
 */
function unreadPayloadWhy(pr: any): string | null {
  if (typeof pr?.body !== "string") return "the pull request's body was not read";
  const files = pr?.files;
  if (!Array.isArray(files) || files.some((file: any) => typeof file?.path !== "string")) return "the pull request's file list was not read";
  if (!Number.isInteger(pr?.changedFiles) || pr.changedFiles > files.length) return `the file list is cut short (${files.length} of ${String(pr?.changedFiles)})`;
  return null;
}

/**
 * The org-side verdict of the sign-off's pure verdict: CANNOT_ASK is `not-run`, SIGNED is `pass`, anything else is `fail`.
 * @param verdict the pure sign-off verdict, with its reasons
 * @param verdict.code `code` -- the pure verdict's exit code
 * @param verdict.reasons `reasons` -- the pure verdict's reasons, quoted by the org-side verdict
 * @param head the pull request's head OID, named by every verdict
 */
function orgSideVerdictOf(verdict: { code: number; reasons: string[]; }, head: string): OrgSideVerdict {
  const short = head.slice(0, 8);
  if (verdict.code === EXIT.CANNOT_ASK) return { kind: "not-run", head, lines: verdict.reasons, why: `owned-path sign-off could not be asked at ${short}` };
  return verdict.code === EXIT.SIGNED
    ? { kind: "pass", head, lines: [], why: `owned-path sign-off satisfied at ${short}` }
    : { kind: "fail", head, lines: verdict.reasons, why: `owned-path sign-off REFUSED at ${short}` };
}

/**
 * THE PURE VERDICT, so every state is exercisable without a PR.
 *
 * A fact is SATISFIED when SOME line names it AND says something about its state -- not just the first
 * line naming it, which is wrong the moment prose explaining the fact precedes the line that states it.
 *
 * A fact whose naming lines disagree on which state holds is a REAL FINDING, never silently resolved by
 * document order: refused with every disagreeing line quoted, distinct from a fact nobody stated at all.
 * The block must name each fact and its state, since "I checked" is refused by construction: writing the state is what makes the author look.
 * A missing diff and an empty diff are different answers, and only the empty one can pass: a check that cannot ask must not report a pass.
 *
 * @param given the changed paths, the pull request body and the facts
 * @param given.changed the paths the change touches, or null when they could not be read
 * @param given.body the pull request body, or null when it could not be read
 * @param given.facts the owned paths and the facts they must state, or null when they could not be read
 */
export function signoffVerdict({ changed, body, facts }: {
        changed: string[] | null; body: string | null;
        facts: { owned: string[]; facts: { id: string; states: string[]; }[]; } | null;
    }): { code: number; reasons: string[]; } {
  const missing = missingInputs(changed, body, facts);
  if (missing.length > 0) return cannotAskVerdict(missing);
  const known = (facts as {owned: string[], facts: {id: string, states: string[]}[]});
  const touched = (changed as string[]).filter((p) => isOwned(p, known.owned));
  if (touched.length === 0) return { code: EXIT.SIGNED, reasons: [] };
  return findingsVerdict(touched, factFindings(body as string, known.facts));
}

const missingInputs = (changed: string[] | null, body: string | null, facts: { owned: string[]; facts: { id: string; states: string[]; }[]; } | null): string[] => [
  changed === null && "the list of changed paths",
  body === null && "the pull request body",
  facts === null && "docs/owned-path-facts.json (absent or malformed)",
].filter((why): why is string => why !== false);

const cannotAskVerdict = (missing: string[]): { code: number; reasons: string[]; } => ({ code: EXIT.CANNOT_ASK, reasons: [
  `CANNOT SAY whether this change is signed off: could not read ${missing.join("; ")}.\n`
  + "  INCONCLUSIVE, never clean -- a check that cannot ask must not report a pass.",
] });

const findingsVerdict = (touched: string[], { unstated, contradicted }: ReturnType<typeof factFindings>): { code: number; reasons: string[]; } => {
  const reasons = [...unstatedReasons(touched, unstated), ...contradictedReasons(contradicted)];
  return { code: reasons.length === 0 ? EXIT.SIGNED : EXIT.REFUSED, reasons };
};

const unstatedReasons = (touched: string[], unstated: { id: string; states: string[]; }[]): string[] => (unstated.length === 0 ? [] : [
  `This PR changes ${touched.length} owned path(s) -- ${touched.slice(0, 4).join(", ")}`
  + `${touched.length > 4 ? ", ..." : ""} -- and its body does not state:\n`
  + unstated.map((f) => `    ${f.id}  (say one of: ${f.states.join(", ")})`).join("\n")
  + "\n\n  These are the paths where a mistake costs a CORPUS rather than a revert, and every failure\n"
  + "  they have had looked correct at the diff. Name each fact and its state; \"I checked\" is refused\n"
  + "  by construction, because writing the state is what makes you look.",
]);

const contradictedReasons = (contradicted: ReturnType<typeof factFindings>["contradicted"]): string[] => (contradicted.length === 0 ? [] : [
  "This PR's body names CONTRADICTING states for the same fact -- document order must not silently\n"
  + "  resolve which one is true:\n"
  + contradicted.map(({ fact, lines: ls }) =>
    `    ${fact.id}:\n${ls.map((line) => `      "${line.trim()}"`).join("\n")}`).join("\n"),
]);

const factFindings = (body: string, facts: { id: string; states: string[]; }[]) => {
  const lines = body.split("\n");
  const unstated: { id: string; states: string[]; }[] = [];
  const contradicted: { fact: { id: string; states: string[]; }; lines: string[]; }[] = [];
  for (const fact of facts) {
    const { declaringLines, statesNamed } = factDeclarations(lines, fact, facts);
    if (declaringLines.length === 0) unstated.push(fact);
    else if (statesNamed.size > 1) contradicted.push({ fact, lines: declaringLines });
  }
  return { unstated, contradicted };
};

/**
 * Does this changed path fall under an owned prefix?
 *
 * Prefix matching on a directory boundary, so `packages/nvda-worker-notes/x` does not match
 * `packages/nvda-worker/`. A bare file path in the list matches exactly. A pull request's own acceptance file is no owner's path.
 *
 * @param changed the changed path
 * @param owned the owned prefixes, from the facts file
 */
export function isOwned(changed: string, owned: string[]) {
  if (isAcceptancePath(changed)) return false;
  return owned.some((prefix) => (prefix.endsWith("/")
    ? changed.startsWith(prefix)
    : changed === prefix || changed.startsWith(`${prefix}/`)));
}

/**
 * Every line THIS fact owns (see `owningFact`) that also says one of its states -- and the set of states
 * they name. `find`-on-first-naming-line is wrong the moment prose explaining a fact precedes the line
 * that actually declares it; this walks every owned line, so a declaration anywhere in the body satisfies
 * the fact regardless of what comes before it.
 *
 * @param lines the pull request body, split into lines
 * @param fact the fact being checked
 * @param fact.id the fact's id, as the body names it
 * @param fact.states the states the fact can be in
 * @param allFacts every fact the facts file names, so a line's owner can be told
 */
function factDeclarations(lines: string[], fact: { id: string; states: string[]; }, allFacts: { id: string; states: string[]; }[]): { declaringLines: string[]; statesNamed: Set<string>; } {
  const declaringLines = lines.filter((line) => owningFact(line, allFacts) === fact
    && fact.states.some((state) => mentionsState(line, state)));
  const statesNamed = new Set(
    declaringLines.flatMap((line) => fact.states.filter((state) => mentionsState(line, state))),
  );
  return { declaringLines, statesNamed };
}

/**
 * Which fact "owns" a line, when it names more than one -- the fact whose id occurs FIRST. A table row
 * for `environmentKey` legitimately lists `provisionRevision` among the fields it hashes; a naive "any
 * fact id on this line" reading would credit environmentKey's OWN state word to provisionRevision too,
 * a false contradiction when provisionRevision's real declaration elsewhere disagrees with prose it never
 * made. Only the first-named fact on a line may claim that line's state word.
 *
 * @param line the line of the pull request body
 * @param allFacts every fact the facts file names
 */
function owningFact(line: string, allFacts: { id: string; states: string[]; }[]): { id: string; states: string[]; } | null {
  let owner = null;
  let earliest = Infinity;
  for (const fact of allFacts) {
    const at = line.indexOf(fact.id);
    if (at !== -1 && at < earliest) { earliest = at; owner = fact; }
  }
  return owner;
}

/**
 * Does `line` say `state`, as a WHOLE WORD? `"unchanged".includes("changed")` is true -- a bare substring
 * test reads one word as declaring two contradicting states of the same fact, purely because one state's
 * spelling contains another's (`environmentKey`'s real states are exactly this pair). Word boundaries are
 * what a reader uses to tell them apart, so the check must too.
 *
 * @param line the line of the pull request body
 * @param state the state word to look for
 */
function mentionsState(line: string, state: string) {
  return new RegExp(`\\b${state.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(line);
}

/**
 * The owned paths and the facts a change to them must state, read from the file `orchestrator` owns.
 *
 * READ, NEVER INLINED: the whole point of the ruling is that the list is the owner's expression of
 * ownership. A copy in this file would be a second spelling of it, and the two would drift -- which is
 * the shape this repository pays for most. An absent or malformed file is CANNOT_ASK, never "nothing is owned".
 *
 * @param path the facts file to read, at the home checkout by default
 */
export function loadFacts(path = resolve(REPO, "docs/owned-path-facts.json")): { owned: string[]; facts: { id: string; states: string[]; }[]; } | null {
  const text = readOrNull(path);
  if (text === null) return null;
  const parsed = parseJsonOrUndefined(text);
  if (!Array.isArray(parsed?.owned) || !Array.isArray(parsed?.facts)) return null;
  return parsed;
}

/**
 * The text parsed as JSON, or undefined when it is not JSON, since JSON.parse never returns undefined.
 * @param text the file's text
 */
const parseJsonOrUndefined = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** `agree`: the same pass or fail as the job. `disagree`: the two differ, which the canary counts. `not-compared`: the home did not run to an end, or the job's verdict was not read. */
export type ShadowOwnedPaths =
  | { on: false; }
  | { on: true; blocks: false; verdict: OrgSideVerdict; job: "pass" | "fail" | null; agreement: "agree" | "disagree" | "not-compared"; };

/**
 * A shadow verdict arms nothing and holds nothing: `blocks` is the literal `false`, and the job stays in `gate`'s `needs`. The job reads the facts file from the pull request's
 * merge ref and this reads the home checkout's, so the two can differ for a pull request that edits that file.
 *
 * @param pr the pull request being shadowed
 * @param given the switches, the job's verdict and the verdict this check makes
 * @param given.switches the project's switches, from which the flag is read
 * @param given.job the job's own verdict on the head, or null when it is not read
 * @param given.verdictOf the org-side verdict of the pull request
 */
export function shadowOwnedPathsVerdict<PR>(pr: PR, { switches, job = null, verdictOf }: {
  switches: Readonly<Record<string, unknown>> | null | undefined; job?: "pass" | "fail" | null; verdictOf: (pr: PR) => OrgSideVerdict;
}): ShadowOwnedPaths {
  if (!outsideOwnedPathsOn(switches)) return { on: false };
  const verdict = verdictOf(pr);
  const agreement = verdict.kind === "not-run" || job === null ? "not-compared" : verdict.kind === job ? "agree" : "disagree";
  return { on: true, blocks: false, verdict, job, agreement };
}

/**
 * @param path the file to read, or undefined for none
 * @returns the file's text, or null when it cannot be read
 */
const readOrNull = (path: string | undefined): string | null => (path ? readTextOrNull(path) : null);

const readTextOrNull = (path: string): string | null => {
  try { return readFileSync(path, "utf8"); } catch { return null; }
};

function main() {
  refuseUnknownFlags(["--diff=", "--body=", "--facts="],
    { entry: import.meta.url, command: "node packages/agent-org/src/ownership/owned-path-signoff.ts" });
  const verdict = verdictOfArguments();
  if (verdict.code === EXIT.SIGNED) {
    process.stdout.write("owned-path sign-off: satisfied.\n");
  } else {
    process.stderr.write(`${verdict.reasons.join("\n")}\n`);
  }
  process.exit(verdict.code);
}

const verdictOfArguments = (): { code: number; reasons: string[]; } => {
  const diffText = readOrNull(flagValue(process.argv, "diff"));
  const bodyText = readOrNull(flagValue(process.argv, "body"));
  const factsPath = flagValue(process.argv, "facts");
  return signoffVerdict({
    changed: diffText === null ? null : diffText.split("\n").map((line) => line.trim()).filter(Boolean),
    body: bodyText,
    facts: factsPath ? loadFacts(factsPath) : loadFacts(),
  });
};

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
