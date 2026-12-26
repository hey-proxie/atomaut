import { statSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { importedNamesFor } from "../lib/local-import-closure.ts";
import type { JobCapabilities } from "./command-classes-and-declarations/result-and-capability.types.ts";
import type { PatternMatchOptions, ClosureHit, ClosureScan, ClosureVisit, CorpusHitText, PatternScanTarget, UnmetClosureRequirement, UnplacedHit } from "./command-classes-and-declarations.types.ts";
import type { ClosureMemo } from "./command-classes-and-declarations/closure-scope-reading.types.ts";
import { createClosureMemo, loadResolution, sourceOf, scopeFor, matchOf, closureEdges } from "./command-classes-and-declarations/closure-scope-reading.ts";
export type { Classification, Section, ClosesReference, ClosesDeclaration, ClosesListDeclaration, JobCapabilities } from "./command-classes-and-declarations/result-and-capability.types.ts";
/** Re-exported for the held packaging test, which still imports the type from this module (see held.txt). */
export type { ClosureHit } from "./command-classes-and-declarations.types.ts";
export { resourcePatternsFrom, FLEET_LAB_PATTERNS, NAMED_NOT_INVOKED, untrimmedFleetMention, declaredFleetAnswer, fleetOrLabAcceptance, declarationDisagreement } from "./command-classes-and-declarations/fleet-and-lab-routing.ts";
export { isDeclarationLine, handRunDeclaration, handRunEvidence, isSectionHeaderLine } from "./command-classes-and-declarations/body-declaration-lines.ts";
export { ENV_ASSIGNMENT, tokenRefusal, doesNeedToken, firstRealToken, jobCapabilities, hasFullHistoryDeclaration, LEADING_CD, stripLeadingCd } from "./command-classes-and-declarations/command-token-refusals.ts";
export { createClosureMemo } from "./command-classes-and-declarations/closure-scope-reading.ts";

/**
 * The gate is the npm script or `check-signals.mjs`, with the name not continued by `-`, `.` or a path separator. A bare word would also refuse test files whose names merely begin with it.
 */
const CHECK_SIGNALS_GATE = /\bcheck-signals(?:\.mjs\b|(?![-.\w/]))/;

/**
 * `runs/` is gitignored, so a GitHub runner has no corpus and these gates read nothing. A gate that reads `runs/` is not the row's to report.
 */
export const CORPUS_PATTERNS = ([
  [/\brules:gate\b/, "reads runs/, which is gitignored and absent in CI"],
  [/\brules:coverage\b/, "reads runs/, which is gitignored and absent in CI"],
  [CHECK_SIGNALS_GATE, "reads runs/, which is gitignored and absent in CI"],
  [/\bcorpus:starvation\b/, "reads runs/, which is gitignored and absent in CI"],
  [/\bscorer:shortcuts\b/, "reads runs/, which is gitignored and absent in CI"],
] as [RegExp, string][]);

/**
 * `mutate` exits 0 when the guard bites, while `Refutation:` reads any non-zero exit as success, so a `Refutation:` line naming `mutate` inverts the verdict and turns a guard that did not bite into a green. Neither convention changes, so the command is refused rather than interpreted.
 */
export const MUTATE_PATTERN = /\bnpm run mutate\b|\bmutation-check\.mjs\b/;

/**
 * `command -v` finds these because they are genuinely executable, so no existence check can catch a line that starts with one. They are flagged by name, since a check that can refuse a line cannot also tell whether its claim is supportable.
 */
export const UNVERIFIABLE_BUILTINS = new Set(["echo", "true", ":", "test", "time", "["]);

/**
 * The shell keywords that open or close a block. They are grammar, not programs, so the filer must not be sent to look for a missing binary. `[[` is left out because `[[ -f x ]]` is a complete one-line command.
 */
export const SHELL_BLOCK_KEYWORDS = new Set(["for", "while", "until", "if", "case", "select", "function",
  "do", "then", "else", "elif", "fi", "done", "esac", "{", "}"]);

const EXECUTE_BITS = 0o111;

/**
 * Does `token` resolve to something executable, the question `command -v` answers. It runs no subprocess, so `classifyCommand` stays pure.
 * @param token the command word to look up
 */
export function isExecutableOnPath(token: string): boolean {
  if (token.includes("/")) return isExecutableFile(token);
  const directories = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  return directories.some((directory) => isExecutableFile(join(directory, token)));
}

function isExecutableFile(path: string): boolean {
  try {
    return (statSync(path).mode & EXECUTE_BITS) !== 0;
  } catch {
    return false;
  }
}

/**
 * `fleet` is false on every GitHub-hosted runner, which has no Windows worker. `token` is false for this job alone, which executes an untrusted PR body's own commands, so a future caller in another job needs its own value. `history` is the one axis a PR controls, through `History: full`.
 */
export const FULL_CAPABILITIES =
  ({ history: true, token: true, fleet: true, corpus: true } as JobCapabilities);

/**
 * The marker is found anywhere in the file, since test files often carry long doc-comment headers.
 */
const REQUIREMENT_HEADER = /^\/\/\s*requires:\s*(.+)$/m;

/**
 * An unrecognised word is never dropped, since a mistyped requirement would then read as needing nothing, a silent pass. Unknown words are judged by `unmetRequirements`, not here.
 * @param text the test file's text
 */
export function testFileRequirements(text: string): string[] {
  const match = REQUIREMENT_HEADER.exec(text);
  if (!match) return [];
  return match[1].split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * A declared write path is trusted only when the file's own text names that subdirectory and contains a real write call there, since a rule that skipped that check would let any comment excuse a file. A declared write that the code does not bear out is named as a wrong declaration, a more specific refusal than plain `corpus`. A verified write exempts the whole closure, not one file, because the definition of `runsRoot()` in `dataset-paths.mjs` matches the call shape one hop down and would bring the refusal back.
 */
const WRITES_HEADER = /^\/\/\s*writes:\s*(\S+)\s*$/m;

/**
 * Deliberately narrow: it catches a wrong declaration, so it recognises only the shapes this repo's `runs/`-writing code takes, not every way a file could write.
 */
const WRITE_CALL_PATTERN = /\b(?:mkdirSync|writeFileSync|createWriteStream)\s*\(|\bbundle\b[^)]*\bcreate\b/;

/**
 * The fragments are concatenated so that the identifier a pattern searches for never appears contiguously in this file, which would otherwise match itself.
 * @param a the first fragment
 * @param b the second fragment
 */
const fingerprint = (a: string, b: string): string => a + b;

/**
 * The spawns that a `token` charge recognises by a string `gh` target. 
 */
const CHARGED_SPAWNS = ["execFileSync", "execSync", "execFile", "spawnSync", "spawn", "run"];

/**
 * A `gh` spawn: one of `CHARGED_SPAWNS` with `gh` as its whole quoted first argument. It is the one copy, shared with the test that imports it, so the spawns that make a test need a token cannot drift from the ones that make a CI job need GH_TOKEN. `npmCliInvocation` is not included, since it runs only npm's own CLIs, never `gh`.
 */
export const SPAWNS_GH = new RegExp(`(?:${CHARGED_SPAWNS.join("|")})\\s*\\(\\s*(['"\`])gh\\1`);

/**
 * What a file must have to be run without a credential or a corpus, derived from what its code does and not from what it mentions. Patterns run against comment-stripped text, so prose describing an operation is never taken for performing it. A `gh` spawn or a direct token read needs a real GH_TOKEN. `runsRoot()` is the one function that reads `runs/`, so a read any other way would be an undocumented door; a sentence naming it reads nothing, while an env-var spelling is a real read written as a string. A shallow-checkout question needs a full-history checkout to answer honestly.
 */
const CLOSURE_REQUIREMENT_PATTERNS =
  ([
    [SPAWNS_GH, "token"],
    [new RegExp(String.raw`\b${fingerprint("GH_TO", "KEN")}\b`), "token"],
    [/\brunsRoot\s*\(/, "corpus", "code"],
    [new RegExp(String.raw`\b(?:${fingerprint("RUNS_R", "OOT")}|${fingerprint("A11Y_RUNS_R", "OOT")})\b`), "corpus"],
    [new RegExp(fingerprint("--is-shallow-repo", "sitory") + String.raw`\b`), "history"],
  ] as [RegExp, "token" | "corpus" | "history", "code"?][]);

/**
 * What a TEST file's imports need that this job lacks. A login is never charged: what an import can reach is not what the test uses, and a test that does call `gh` fails when it runs, with `gh`'s own reason. The corpus and the history are charged, since a run without them can pass on nothing.
 * @param entry the test file
 * @param capabilities what this job can do
 */
export function unmetClosureRequirements(entry: string, capabilities: JobCapabilities): UnmetClosureRequirement[] {
  return unmetScriptRequirements(entry, capabilities).filter(({ requirement }) => requirement !== "token");
}

/**
 * What a PROGRAM started by `pnpm run <script>` needs that this job lacks. A login is charged here, since the line runs the program itself, as a bare `gh` line does.
 * @param entry the program's file
 * @param capabilities what this job can do
 */
export function unmetScriptRequirements(entry: string, capabilities: JobCapabilities): UnmetClosureRequirement[] {
  return deriveClosureRequirements(entry)
    .filter((hit) => (capabilities as Record<string, boolean>)[hit.requirement] !== true)
    .map((hit) => ({ requirement: hit.requirement, message: closureRequirementMessage(hit) }));
}

/**
 * A wrong declaration names the file's own claim as the failure, so the reader fixes the comment that no longer describes the file, not the test.
 * @param hit the closure hit to describe
 */
export function closureRequirementMessage(hit: ClosureHit): string {
  const { requirement, file, line, chain } = hit;
  const entryLabel = basename(chain[0]);
  const fileLabel = basename(file);
  const suffix = refusalSuffix(hit);
  if (chain.length <= 1) return `${entryLabel} requires ${requirement}, at ${fileLabel}:${line}${suffix}`;
  const hops = hopNamesOf(chain);
  return `${entryLabel} requires ${requirement} via ${hops.join(" → ")} → ${fileLabel}:${line}${suffix}`;
}

function refusalSuffix(hit: ClosureHit): string {
  if (!hit.wrongDeclaration) return noParserNote(hit.noParser);
  return ` -- ${basename(hit.file)} declares \`// writes:\` a path its own code does not bear out; refusing rather `
    + "than trusting an unverified claim";
}

function hopNamesOf(chain: string[]): string[] {
  const hops: string[] = [];
  for (let hopIndex = 0; hopIndex < chain.length - 1; hopIndex++) {
    const names = importedNamesFor(chain[hopIndex], chain[hopIndex + 1]);
    hops.push(names[0] ?? basename(chain[hopIndex + 1]));
  }
  return hops;
}

/**
 * A refusal that came from the fallback names the fallback, since with no parser the scan may read a sentence in a string as a corpus read, which says nothing certain about the file.
 * @param rejected the resolver's account of each place it looked, or undefined
 */
function noParserNote(rejected: string | undefined): string {
  if (rejected === undefined) return "";
  return " -- found by the FALLBACK full-text scan, because no TypeScript parser could be loaded: a call to the corpus resolver named in a string or in an unreached "
    + "function is charged as a read here, so this may not be a finding about this file. Make `typescript` resolvable and run it again. "
    + rejected;
}

/**
 * Every requirement reachable from the entry's local-import closure, each named by the first file that proves it, with its line and the chain of files down to it. The chain names the hop, so a reader is sent to the cause and not only to the test.
 *
 * A `corpus` hit is checked against that same file's own `// writes:` declaration first, so a verified write is skipped and a declaration the code does not bear out is recorded with `wrongDeclaration`. The whole file's text is scanned, so a test that imports one export is charged for every spawn in the file.
 *
 * The entry is scanned whole, but an imported module only at its top level, because importing runs only that. Only the corpus is charged this way. A corpus hit depends on the parser, since the parser decides what string content and unreached bodies count, while `token` and `history` read the text whole. A file already scanned is scanned again only with the names not yet seen, so the order imports are met in can never hide a reachable body.
 * @param entry absolute path to the entry file
 * @param memo shared across entries by a caller scanning a tree that is not changing under it
 */
export function deriveClosureRequirements(entry: string, memo: ClosureMemo = createClosureMemo()): ClosureHit[] {
  const scan: ClosureScan = { entry, memo, found: new Map<string, ClosureHit>(), exempt: new Set<string>(), seen: new Map<string, Set<string>>() };
  walkClosure(scan, { file: entry, chain: [], names: new Set<string>() });
  memo.visited.set(entry, new Set(scan.seen.keys()));
  return scan.found.values().toArray();
}

function walkClosure(scan: ClosureScan, { file, chain, names }: ClosureVisit): void {
  const prior = scan.seen.get(file);
  const nothingToScan = (prior && [...names].every((name) => prior.has(name))) || !isFile(file);
  if (nothingToScan) return;
  const union = new Set([...(prior ?? []), ...names]);
  scan.seen.set(file, union);
  const { text, codeOnly } = sourceOf(scan.memo, file);
  const reach = scopeFor(scan.memo, { file, codeOnly, names: union, isEntry: file === scan.entry });
  const hereChain = [...chain, file];
  matchRequirementPatterns(scan, { file, text, codeOnly, reach, chain: hereChain });
  for (const { target, names: edgeNames } of closureEdges(file, reach.referenced, scan.memo)) walkClosure(scan, { file: target, chain: hereChain, names: edgeNames });
}

/**
 * A directory is no entry to walk, as a missing path is, since reading a directory throws. A missing path answers false rather than throwing.
 * @param path the path to test
 */
export function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

function matchRequirementPatterns(scan: ClosureScan, here: PatternScanTarget): void {
  for (const [index, [pattern, requirement, subject]] of CLOSURE_REQUIREMENT_PATTERNS.entries()) {
    if (scan.found.has(requirement) || scan.exempt.has(requirement)) continue;
    matchOnePattern(scan, here, { index, pattern, requirement, subject });
  }
}

function matchOnePattern(scan: ClosureScan, here: PatternScanTarget,
  { index, pattern, requirement, subject }: PatternMatchOptions): void {
  const matchedText = requirement === "corpus" ? (subject === "code" ? here.reach.codeScope : here.reach.scope) : here.codeOnly;
  const match = matchOf(here.reach, { index, pattern, text: matchedText });
  if (match) recordClosureHit(scan, { requirement, file: here.file, text: here.text, codeOnly: here.codeOnly, match, chain: here.chain });
}

function recordClosureHit(scan: ClosureScan, hit: UnplacedHit): void {
  const located: ClosureHit = { requirement: hit.requirement, file: hit.file, line: lineNumberOf(hit.text, hit.match.index), chain: hit.chain };
  if (hit.requirement === "corpus") recordCorpusHit(scan, located, hit);
  else scan.found.set(hit.requirement, located);
}

function recordCorpusHit(scan: ClosureScan, located: ClosureHit, hit: CorpusHitText): void {
  const writesPath = declaredWritePath(hit.text);
  const { rejected } = loadResolution(scan.memo);
  if (writesPath === null) {
    scan.found.set("corpus", rejected === null ? located : { ...located, noParser: rejected });
  } else if (writeDeclarationHolds(hit.codeOnly, writesPath)) {
    scan.exempt.add("corpus");
  } else {
    scan.found.set("corpus", { ...located, wrongDeclaration: true });
  }
}

/**
 * @param text the file's text
 * @returns the declared path (e.g. `runs/git-fixture-cache`), or null if undeclared.
 */
function declaredWritePath(text: string): string | null {
  const match = WRITES_HEADER.exec(text);
  return match ? match[1] : null;
}

/**
 * Both must hold, or the declaration is wrong rather than merely unverifiable: a real subdirectory this file never writes to is as wrong as one it does not mention.
 * @param codeOnly the file's text with comments blanked
 * @param writesPath the declared write path
 */
function writeDeclarationHolds(codeOnly: string, writesPath: string) {
  const subdir = writesPath.replace(/^runs\//, "");
  return subdir.length > 0 && codeOnly.includes(subdir) && WRITE_CALL_PATTERN.test(codeOnly);
}

/**
 * @param text the text the match was found in
 * @param index the match's offset in the text
 */
function lineNumberOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

/**
 * Which of the requirements this job cannot satisfy, named and not counted, since "needs history" and "needs a token" send an author to opposite fixes. A requirement with no key in `capabilities` reads as unmet, never as satisfied by default.
 * @param requirements the requirement words a header declared
 * @param capabilities what this job can do
 */
export function unmetRequirements(requirements: string[], capabilities: JobCapabilities): string[] {
  return requirements.filter((request) => (capabilities as Record<string, boolean>)[request] !== true);
}

/**
 * The package.json scripts that run a whole suite, longest first so the alternation matches `test:all` rather than `test`. It is a literal list, not derived: other `test:*` scripts run other trees or have no fixed glob, so deriving it would widen silently. The acceptance-commands test pins it to `package.json`.
 */
export const SUITE_SCRIPTS = ["test:ts", "test:org", "test:all", "test"];

/**
 * The lookahead rather than `\b`, since `\b` after `test` would match `test:python`, a different population. It is global and read with `matchAll` only, since `exec` carries `lastIndex` between calls and a chained command would be read from the middle.
 */
export const SUITE_COMMAND = new RegExp(
  String.raw`(?:^|&&|\|\||;)\s*p?npm\s+(?:run\s+)?(${SUITE_SCRIPTS.join("|")})(?![:\w-])`, "g");
