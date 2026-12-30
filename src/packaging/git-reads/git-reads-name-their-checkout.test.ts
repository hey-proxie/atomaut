/**
 * #3363: A `git` READ THAT NAMES NO CHECKOUT ASKS WHICHEVER REPOSITORY THE PROCESS HAPPENS TO BE IN. The tick's `WorkingDirectory` is the
 * TOOL's checkout, so such a read there answers about the tool while `gh` is asked about the PROJECT: two repositories, one count.
 *
 * TWO THINGS HERE, AND WHICH ONE ANSWERS WHICH QUESTION:
 *   (2) POPULATION -- every `git` call site under `src/` either names a checkout or is in `UNNAMED_CALLS` with a reason. A
 *                     new one that does neither fails here, which is how the next unnamed read is met before the tick meets it.
 *   (4) POSITIVE CONTROLS, NAMED (an emptiness assertion points at its control): the parser finds the call in the fixture copy of the
 *       pre-#3363 `defaultGit` and reports it unnamed; a multi-line call is read as one call; and every table entry still names a site
 *       that exists.
 *
 * WHAT THE PARSER DOES NOT SEE, said here rather than found later: a `git` whose executable is not the literal `"git"` as a call's first
 * argument (a variable holding it), and a `cwd` that is named but wrong. "Names a checkout" is a statement about the call's text, not about
 * which checkout; `process.cwd()` is refused as a name, because it is exactly the unnamed case spelled out.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { stripComments } from "@hey-proxie/toolchain/lib/source-text";

import { toolSources } from "../tool-copy/tool-source.ts";
import type { ToolFile } from "../tool-copy/tool-source.types.ts";
import type { BalanceRequest, BalanceScan, BalanceStep, CallSite, StringScan, UnnamedCallReason } from "./git-reads-name-their-checkout.types.ts";

/**
 * Index just past the string literal starting at `at`, an interpolation of a template included. Throws on an unterminated one.
 * @param text the source being scanned
 * @param at the index of the literal's opening quote
 */
function skipString(text: string, at: number): number {
  const quote = text[at];
  let cursor = at + 1;
  while (cursor < text.length) {
    if (text[cursor] === quote) return cursor + 1;
    cursor = cursorPastCharacter({ text, cursor, quote });
  }
  throw new Error(`unterminated string at ${at}`);
}

function cursorPastCharacter({ text, cursor, quote }: StringScan): number {
  if (text[cursor] === "\\") return cursor + 2;
  if (quote === "`" && text[cursor] === "$" && text[cursor + 1] === "{") return skipBalanced({ text, at: cursor + 1, open: "{", close: "}" });
  return cursor + 1;
}

/** `<identifier>("git", ...)`: matched by shape and not by function name, because a local `run()` or `git()` seam is how a spawn slips a list of names. */
const GIT_CALL = /\b[A-Za-z_$][\w$]*\(\s*(["'])git\1/g;

/**
 * Every `git` call in `file`, comments stripped, a call that wraps over several lines read as ONE call (its text is the whole of it).
 * @param file the tool source to scan
 * @param file.path the file's path in the repository
 * @param file.text the file's source, as written
 */
export function gitCallSites({ path, text }: ToolFile): CallSite[] {
  const code = stripComments(text);
  return code.matchAll(GIT_CALL).map((match) => {
    const open = (match.index ?? 0) + match[0].indexOf("(");
    const call = code.slice(match.index, skipBalanced({ text: code, at: open, open: "(", close: ")" }));
    return { file: path, line: code.slice(0, match.index).split("\n").length, call };
  }).toArray();
}

/**
 * Index just past the bracket pair opening at `at`, strings skipped. Throws when it never closes: a parse that fails must be loud.
 * @param options the source, the index of the opening bracket and the brackets
 * @param options.text the source being scanned
 * @param options.at the index of the opening bracket
 * @param options.open the opening bracket character
 * @param options.close the closing bracket character
 */
function skipBalanced({ text, at, open, close }: BalanceRequest): number {
  let scan: BalanceScan = { cursor: at, depth: 0, closedAt: null };
  while (scan.closedAt === null && scan.cursor < text.length) scan = stepBalanced({ text, scan, open, close });
  if (scan.closedAt === null) throw new Error(`unbalanced ${open}${close} at ${at}`);
  return scan.closedAt;
}

function stepBalanced({ text, scan, open, close }: BalanceStep): BalanceScan {
  const char = text[scan.cursor];
  if (['"', "'", "`"].includes(char)) return { ...scan, cursor: skipString(text, scan.cursor) };
  const opened = char === open ? scan.depth + 1 : scan.depth;
  const depth = char === close ? opened - 1 : opened;
  if (char === close && depth === 0) return { ...scan, depth, closedAt: scan.cursor + 1 };
  return { ...scan, depth, cursor: scan.cursor + 1 };
}

/**
 * A call names its checkout when its text carries a `cwd`, a `-C` or the tick's `PROJECT_GIT`/`gitInvocation` -- and the name is not `process.cwd()`.
 * @param site the call site to check
 * @param site.call the call's text, as written
 */
export function namesItsCheckout({ call }: CallSite): boolean {
  const isNamed = /\bcwd\b|["']-C["']|\bPROJECT_GIT\b|\bgitInvocation\(/.test(call);
  return isNamed && !/process\.cwd\(\)/.test(call);
}

/**
 * `git` calls that name no checkout in their own text, each with why that is right (or, for `filed`, the row that fixes it). The
 * classification was made by reading each call's callers and the units that run the tick (measured 2026-10-04, #3363); the import
 * closure of the tick was computed by regular expression and its string-reference edges checked by hand, not by a full parse.
 */
const UNNAMED_CALLS: UnnamedCallReason[] = [
  { file: "src/acceptance-commands/suite-and-checkout-commands/acceptance-path-existence.ts", call: '"ls-files"', kind: "session", reason: "reached only by `unresolvedAcceptancePaths`, whose one caller is `row-file`, which an author runs in their own worktree" },
  { file: "src/worktree/branch-inventory-report.ts", call: '"git"', kind: "session", reason: "the `branches:inventory` CLI, run by an operator standing in the project tree; no unit or workflow runs it" },
  { file: "src/ticket-mode/local-review-command.ts", call: '"git"', kind: "session", reason: "the `ticket:review-local` CLI, run by a ticket worker standing in its own worktree, whose diff is the one reviewed; no importer" },
  { file: "src/host/control-plane-hygiene.ts", call: '"git"', kind: "session", reason: "the `hygiene:report` CLI derives `this checkout` from where the operator runs it; no importer" },
  { file: "src/host-units/host-drift-findings-and-notes/git-identity-notes.ts", call: '"--file", path', kind: "param", reason: "`git config --file <path>` reads the named file and no repository" },
  { file: "src/install/herdr-upkeep/herdr-upkeep.ts", call: '"ls-remote"', kind: "param", reason: "`git ls-remote --tags <https url>` reads the named remote and no repository: the release tags of a herdr plugin's GitHub repository (A11-184)" },
  { file: "src/checkout/mark-primary-checkout-program.ts", call: '"git"', kind: "session", reason: "`primary:mark` marks THIS checkout by design: the directory the operator runs it in" },
  { file: "src/merge-guard/lookups.ts", call: '"ls-remote"', kind: "session", reason: "`lookupBranchTip` is called only by the merge-guard CLI, which CI and the pre-push hook run in the project checkout" },
  { file: "src/merge-guard/reconciliation.ts", call: '"--git-common-dir"', kind: "param", reason: "the checkout is the spawner's `cwd`: CI, the pre-push hook, or `row-claim` run by an author in their own" },
  { file: "src/pr-open/git-and-row-reads.ts", call: '"git"', kind: "session", reason: "`pr:open`/`pr:edit` read the diff of the branch tree the author stands in; no importer" },
  { file: "src/queue/queue-stalled-program.ts", call: '"git"', kind: "session", reason: "a CLI CI runs in the project checkout (`auto-arm.yml`)" },
  { file: "src/queue/queue-stalled-program/pr-examination.ts", call: '"git"', kind: "session", reason: "a CLI CI runs in the project checkout (`auto-arm.yml`)" },
  { file: "src/ready-label-audit/dead-claim-check.ts", call: '"git"', kind: "session", reason: "`ready:audit`, run nightly by CI in the project checkout; `row-claim` imports only its label constants" },
  { file: "src/readings/reconstitution-drill.ts", call: '"clone"', kind: "param", reason: "clones an explicit URL into an explicit temp directory and reads no cwd repository" },
  { file: "src/readings/reconstitution-drill.ts", call: '"remote", "get-url"', kind: "session", reason: "`--clone` with no `--repo-url` DELIBERATELY means this checkout (its documented default); no importer, no unit" },
  { file: "src/specs/region-paths.ts", call: '"ls-files", "--"', kind: "session", reason: "`trackedFilesUnder` is the default of `directoryReservations`, whose only caller is `row-file`, run in the author's worktree" },
  { file: "src/worktree/rescue-hunk.ts", call: '"git", commandArguments', kind: "session", reason: "the `rescue:hunk` CLI reads and writes the tree it is run in; no importer" },
  { file: "src/worktree/rescue-hunk.ts", call: '"merge-file"', kind: "param", reason: "`merge-file` works on absolute temp-directory paths and reads no repository" },
  { file: "src/row-claim/claim-writes/worktree-claim.ts", call: '"git"', kind: "param", reason: "the default `run` sets no `cwd` because the SPAWNER does: an author runs it from their own worktree" },
  { file: "src/row-claim/worktree/claim-worktree-creation.ts", call: '"git"', kind: "param", reason: "the default `run` sets no `cwd` because the SPAWNER does: an author runs it from their own worktree" },
  { file: "src/row-claim/worktree/claim-worktree-removal.ts", call: '"git"', kind: "param", reason: "the default `run` sets no `cwd` because the SPAWNER does: an author runs it from their own worktree" },
  { file: "src/row-claim/worktree/worktree-git-readings/git-refs.ts", call: '"git"', kind: "param", reason: "the caller's `run` (default `defaultRun`) sets no `cwd` because the SPAWNER does: an author runs it from their own worktree" },
  { file: "src/row-claim/worktree/worktree-git-readings/local-branch.ts", call: '"git"', kind: "param", reason: "the caller's `run` (default `defaultRun`) sets no `cwd` because the SPAWNER does: an author runs it from their own worktree" },
  { file: "src/row-claim/worktree/worktree-git-readings/origin-branches.ts", call: '"git"', kind: "param", reason: "the caller's `run` (default `defaultRun`) sets no `cwd` because the SPAWNER does: an author runs it from their own worktree" },
  { file: "src/row-claim/worktree/worktree-git-readings/worktree-cap.ts", call: '"git"', kind: "param", reason: "the caller's `run` (default `defaultRun`) sets no `cwd` because the SPAWNER does: an author runs it from their own worktree" },
  { file: "src/row-reachability/origin-reads.ts", call: '"git"', kind: "session", reason: "spawned only by `row-claim check` (author-run) and inherits that `cwd`" },
  { file: "src/worktree/stash-whose.ts", call: '"git"', kind: "session", reason: "the `stash:whose` CLI reads the stash of the repository the operator stands in; no importer" },
  { file: "src/worktree/stranded-branches/pushed-branches.ts", call: '"git"', kind: "session", reason: "the `branches:stranded` CLI, run by an operator in the project tree; no importer" },
  { file: "src/trunk/trunk-revert-guard.ts", call: '"git"', kind: "session", reason: "a CLI `trunk.yml` runs on the project checkout; no importer" },
];

const sources = toolSources();
const sites = sources.flatMap(gitCallSites);
const unnamed = sites.filter((site) => !namesItsCheckout(site));
const claimedBy = (site: CallSite) => UNNAMED_CALLS.filter((r) => r.file === site.file && site.call.includes(r.call));

test("#3363 (2) POPULATION: every `git` call under src/ names a checkout or is listed, with its kind and reason", () => {
  assert.ok(sites.length > 30, `the parser found the population (${sites.length} sites)`);
  const orphans = unnamed.filter((site) => claimedBy(site).length === 0)
    .map((s) => `${s.file}:${s.line}  ${s.call.replaceAll(/\s+/g, " ").slice(0, 110)}`);
  assert.deepEqual(orphans, [], "a git call that names no checkout and has no reason asks whichever repository the tick is in");
  const ambiguous = unnamed.filter((site) => claimedBy(site).length > 1).map((s) => `${s.file}:${s.line}`);
  assert.deepEqual(ambiguous, [], "one reason per entry: a call matched by two entries is an entry that is not one reason");
});

test("#3363 (4) CONTROL: every table entry still names a call site that exists, and gives a reason", () => {
  const stale = UNNAMED_CALLS.filter((r) => unnamed.every((s) => !(s.file === r.file && s.call.includes(r.call))));
  assert.deepEqual(stale.map((r) => `${r.file}: ${r.call}`), [], "an entry for a call that is gone, or that now names its checkout, is dead weight");
  assert.deepEqual(UNNAMED_CALLS.filter((r) => r.reason.trim().length < 20).map((r) => r.file), [], "a reason");
  assert.deepEqual(filedWithoutRow(UNNAMED_CALLS), [], "a DEFECT held in this table names the row that fixes it, so it is a ratchet and not an exemption");
});

/**
 * The files whose `filed` entry names no row (`#<n>:` first): a defect held without its fix is an exemption.
 * @param table the reason entries to check
 */
const filedWithoutRow = (table: UnnamedCallReason[]) => table.filter((r) => r.kind === "filed" && !/^#\d+:/.test(r.reason)).map((r) => r.file);

const filedEntry = (reason: string): UnnamedCallReason => ({ file: "src/x.mjs", call: '"git"', kind: "filed", reason });

test("#3366 (4) CONTROL: the filed-row check flags a `filed` entry with no row and passes one with a row (the table itself holds none once the defects land)", () => {
  assert.deepEqual(filedWithoutRow([filedEntry("a defect with no row named here")]), ["src/x.mjs"]);
  assert.deepEqual(filedWithoutRow([filedEntry("#3366: a defect with its row named here")]), []);
});

const OLD_DEFAULT_GIT = `
/** @type {Run} */
const defaultGit = (args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: sandboxGitEnv() });
`;

test("#3363 (4) CONTROL: the parser finds the pre-#3363 `defaultGit` and reports it as naming no checkout", () => {
  const found = gitCallSites({ path: "src/x.ts", text: OLD_DEFAULT_GIT });
  assert.equal(found.length, 1);
  assert.equal(namesItsCheckout(found[0]), false);
});

test("#3363 (4) CONTROL: a call wrapped over several lines is one call, and its `cwd` on a later line counts", () => {
  const wrapped = `const read = (args) =>\n  execFileSync(\n    "git",\n    args,\n    { encoding: "utf8",\n      cwd: root },\n  );\nrun('git', ["a", \`\${x("y")}\`]);`;
  const found = gitCallSites({ path: "x.mjs", text: wrapped });
  assert.deepEqual(found.map((s) => namesItsCheckout(s)), [true, false]);
  assert.equal(found.length, 2);
  assert.equal(namesItsCheckout({ file: "x", line: 1, call: 'execFileSync("git", args, { cwd: process.cwd() })' }), false, "process.cwd() is the unnamed case");
  assert.equal(namesItsCheckout({ file: "x", line: 1, call: 'run("git", ["-C", root, "status"])' }), true);
});

test("#3366 (2) the `ls-files` of `trackedTopLevelDirs` is IN the population and names its checkout (the marker notices the remedy)", () => {
  const own = sites.filter((s) => s.file === "src/specs/region-paths.ts" && s.call.includes('["ls-files"]'));
  assert.equal(own.length, 1, "the parser sees the whole-tree `ls-files` in region-paths.ts, and only that one");
  assert.equal(namesItsCheckout(own[0]), true);
});
