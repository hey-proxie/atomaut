// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- recordClaimRefusal writes only the ledger file, under a temporary directory; every refusal here is a fixed text, and nothing in this file spawns gh.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAIM_REFUSAL_TEXTS, recordClaimRefusal } from "../../row-claim-program.ts";
import { readClaimRefusals } from "../../org-health/claim-and-tick-readings.ts";
import { groupByClass } from "../../failures/class-repeat-program.ts";
import { CLAIM_GUARD_HELD_KIND, CLAIM_REFUSED_KIND } from "../../failures/failure-ledger.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "row-claim-refusal-kind-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const NOW = Date.UTC(2026, 9, 13, 9, 0);

const WORKTREE_CAP = "this checkout holds 356 live worktrees, at or over the cap of 100 (agent-org#1036). Refusing before any write: a claim creates a worktree, and the count falls only when the prune removes some.";
const TREE_EXISTS = "--worktree=../wt-15 ALREADY EXISTS, stamped by `worker-agent-org-1000`. Refusing before any write.";
const B4_OVERLAP = "overlaps #878 in a11ign/agent-org, which already touches: .github/workflows/ci.yml. B4: no two open pull requests touch the same file -- sequence with that PR's author, or narrow this row's region to what does not overlap.";

const RULE_BEHIND = "THIS CHECKOUT'S COPY OF THE RULE IS 3 COMMIT(S) BEHIND THE RELEASE THE HOST RUNS (v0.183.3).";

const ALREADY_CLAIMED = "issue is already claimed by worker-5455 -- and the worktree it had just created was removed";
const WAITING_FOR_UNMET = "`Waiting-for: closed a11ign/agent-org#1185` is not yet true: the row cannot be finished until it is, and a claim on it is released again. Claim it once the condition holds.";
/**
 * A copy of `src/` run outside any git work tree is the guard unable to ask, which is not a failed claim.
 */
const CANNOT_ASK_NO_TREE = "CANNOT ASK whether this checkout's copy of the rule is current: /scratch/copy is not inside a git work tree, so there is\n  no repository to compare against `origin/main`. This refuses rather than assuming it is up to date.";

const UNREADABLE_READ = "row-claim: could not read issue #15 from a11ign/agent-org -- refusing to guess whether it is claimed. Command failed: gh issue view 15";
const B4_NOT_ASKABLE = "B4 COULD NOT BE ASKED which rows are already claimed: that list could not be read, so this row's Region cannot be compared with theirs. INCONCLUSIVE, not clear -- retry the claim (the gate offers the row again by itself).";
const UNKNOWN_TRACKER = "no tracker with key `nope` is declared in .agent-org/project.json (declared: the empty key); nothing is defaulted to another tracker's row of the same number";
/**
 * An unresolvable `origin/main` is a failure of the claim path, not the guard working.
 */
const CANNOT_ASK_NO_HISTORY = "CANNOT ASK whether this checkout's copy of the rule is current: `origin/main` is not\n  resolvable here and the checkout holds no release tag. A verdict computed from a rule that may\n  have been replaced is worse than no verdict, so this refuses rather than assuming it is up to\n  date. `git fetch --tags origin` and try again.";

/** A read the rate limit refused: one outage, the guard working. */
const RATE_LIMITED_READ = "row-claim: could not read issue #15 from a11ign/agent-org -- refusing to guess whether it is claimed. Command failed: gh issue view 15\ngh said: GraphQL: API rate limit already exceeded for user ID 328832207.";

/** The guard's refusals, which are written as claim-guard-held: class-repeat does not count them. */
const GUARD_HELD = [WORKTREE_CAP, TREE_EXISTS, B4_OVERLAP, RULE_BEHIND, ALREADY_CLAIMED, WAITING_FOR_UNMET, CANNOT_ASK_NO_TREE];
/** The refusals of the claim path itself, which stay claim-refused. */
const FAILURES = [UNREADABLE_READ, B4_NOT_ASKABLE, UNKNOWN_TRACKER, CANNOT_ASK_NO_HISTORY];

/**
 * Writes each refusal in order, one ledger line per call a minute apart, and returns the ledger's lines.
 *
 * @param name the ledger's file name in the scratch directory
 * @param refusals the refusals to write, in order
 */
function ledgerOf(name: string, refusals: string[]): string[] {
  const logPath = join(SCRATCH, `${name}.ledger`);
  for (const [i, refusal] of refusals.entries()) recordClaimRefusal(refusal, { logPath, now: NOW + i * 60_000 });
  return readFileSync(logPath, "utf8").split("\n").filter((line) => line !== "");
}

/**
 * The ref a refusal is recorded under is its first line, the cause.
 *
 * @param refusal the refusal text
 */
const firstLineOf = (refusal: string): string => refusal.split("\n", 1)[0].trim();

test("POSITIVE CONTROL: each failure of the claim path writes claim-refused, with its first line as the ref", () => {
  const lines = ledgerOf("failures", FAILURES);
  assert.equal(lines.length, FAILURES.length, "one refusal, one ledger line");
  for (const [refusalIndex, refusal] of FAILURES.entries()) {
    assert.equal(lines[refusalIndex].split("\t", 1)[0], CLAIM_REFUSED_KIND, refusal);
    assert.equal(lines[refusalIndex].split("\t", 3)[2], firstLineOf(refusal));
  }
});

test("POSITIVE CONTROL: each refusal that is the guard working writes claim-guard-held, and no claim-refused line", () => {
  const refusals = [...GUARD_HELD, RATE_LIMITED_READ];
  const lines = ledgerOf("guard-held", refusals);
  assert.deepEqual(lines.map((line) => line.split("\t", 1)[0]), refusals.map(() => CLAIM_GUARD_HELD_KIND));
  for (const [i, refusal] of refusals.entries()) assert.equal(lines[i].split("\t", 3)[2], firstLineOf(refusal), refusal);
});

test("NEGATIVE CONTROL: a guard refusal is not a claim-refused line, and a failure is not a claim-guard-held line", () => {
  const guard = ledgerOf("negative-guard", GUARD_HELD);
  assert.ok(guard.every((line) => !line.startsWith(`${CLAIM_REFUSED_KIND}\t`)), guard.join("\n"));
  const failed = ledgerOf("negative-failure", FAILURES);
  assert.ok(failed.every((line) => !line.startsWith(`${CLAIM_GUARD_HELD_KIND}\t`)), failed.join("\n"));
});

test("the guard-working refusals still reach signal 26's reading, beside the failures, through readClaimRefusals", () => {
  const all = [...GUARD_HELD, ...FAILURES, RATE_LIMITED_READ];
  const path = join(SCRATCH, "signal-26.ledger");
  for (const [i, refusal] of all.entries()) recordClaimRefusal(refusal, { logPath: path, now: NOW + i * 60_000 });
  const reasons = readClaimRefusals({ path })?.map(({ reason }) => reason);
  assert.deepEqual(reasons, all.map(firstLineOf), "every refusal is counted, the guard's and the failure's alike");
});

const repeat = (classKey: string) => [{ classKey, refs: ["first", "second"], newestAt: NOW }];

test("class-repeat groups a repeat of claim-guard-held as no class, and a repeat of claim-refused as one", () => {
  assert.deepEqual(groupByClass([], [], repeat(CLAIM_GUARD_HELD_KIND)), [], "a guard working is no class and no repeat");
  assert.deepEqual(groupByClass([], [], repeat(CLAIM_REFUSED_KIND)).map(({ id }) => id), [CLAIM_REFUSED_KIND], "a failure repeated is a class");
});

/**
 * A refusal literal is the quoted text after `reason:` or `refusal:`, on a line that returns `claimed`, `proceed` or `ok` as `false`, or on a `refusal:` key.
 * A multi-line return keeps its `false` marker on the line above, which is why that line is read too.
 */
const LITERAL = /\b(reason|refusal): (`(?:[^`\\\n]|\\.)*`|"(?:[^"\\\n]|\\.)*")/g;
const RETURNS_REFUSAL = /\b(?:claimed|proceed|ok): false\b/;

/**
 * A refusal built in a variable or in another module is not read here, and is classed at runtime by its default, claim-refused.
 * The text of an Error thrown into the claim is not read here either.
 *
 * @param source the source text to scan
 * @returns each refusal literal in `source`, its `${...}` read as `X` and its escapes undone; a literal that opens with a variable is left out (its text is classed where the variable is built)
 */
function refusalLiterals(source: string): string[] {
  const lines = source.split("\n");
  return lines.flatMap((line, lineIndex) => /^\s*(?:\/\/|\/?\*)/.test(line) ? [] : line.matchAll(LITERAL)
    .filter((match) => match[1] === "refusal" || RETURNS_REFUSAL.test(`${lines[lineIndex - 1] ?? ""}\n${line}`))
    .filter((match) => !match[2].startsWith("`${"))
    .map((match) => match[2].slice(1, -1).replaceAll(/\$\{[^}]*\}/g, "X").replaceAll(/\\(.)/g, "$1"))
    .toArray());
}

/**
 * The release command's own `--answer=` refusal is not a claim refusal and is not written to the ledger, so it is left out.
 */
const NOT_A_CLAIM_REFUSAL = new Set(["--answer=<session> needs a session, not an empty string"]);

/**
 * Returns the texts no table entry classes.
 *
 * @param texts the refusal texts to check
 * @param table the entries that class the texts
 */
const unclassed = (texts: string[], table: typeof CLAIM_REFUSAL_TEXTS = CLAIM_REFUSAL_TEXTS): string[] =>
  texts.filter((text) => !NOT_A_CLAIM_REFUSAL.has(text) && table.every(({ pattern }) => !pattern.test(text)));

const CLAIM_FOLDER_FILES = readdirSync(new URL("../../row-claim/", import.meta.url)).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
const ROW_CLAIM_SOURCE = [readFileSync(new URL("../../row-claim-program.ts", import.meta.url), "utf8"), ...CLAIM_FOLDER_FILES.map((name) => readFileSync(new URL(`../../row-claim/${name}`, import.meta.url), "utf8"))].join("\n");

test("every refusal literal row-claim.ts builds is classed beside its kind, so an unlisted one is a red build", () => {
  assert.ok(CLAIM_FOLDER_FILES.length > 0, "the folder row-claim/ was read: its modules hold the refusals the claim builds");
  const built = refusalLiterals(ROW_CLAIM_SOURCE);
  assert.ok(built.includes("issue is already claimed by X"), `the scan missed the claimed-by refusal: ${built.join(" | ")}`);
  assert.ok(built.some((text) => text.startsWith("`Waiting-for: X` is not yet true")), `the scan missed the Waiting-for refusal: ${built.join(" | ")}`);
  assert.deepEqual(unclassed(built), [], "a refusal literal in row-claim.ts that CLAIM_REFUSAL_TEXTS does not list: name it beside its kind");
});

test("POSITIVE CONTROL: a refusal written without a kind is unclassed, and is classed once it is listed beside one", () => {
  const added = "  if (stale) return { claimed: false, reason: `a brand new refusal the guard never named ${stale}` };";
  const built = refusalLiterals(added);
  assert.deepEqual(built, ["a brand new refusal the guard never named X"], "the scan reads the added refusal");
  assert.deepEqual(unclassed(built), built, "with no entry it is reported, which is the red build");
  const classed = [...CLAIM_REFUSAL_TEXTS, { pattern: /^a brand new refusal/, kind: CLAIM_GUARD_HELD_KIND }];
  assert.deepEqual(unclassed(built, classed), [], "green once it is classed");
});
