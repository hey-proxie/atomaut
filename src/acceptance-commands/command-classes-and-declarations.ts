import { readFileSync, statSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { blankComments } from "../lib/blank-comments.ts";
import { importedNamesFor } from "../lib/local-import-closure.ts";
import { type JobCapabilities } from "./command-classes-and-declarations/result-and-capability-types.ts";
import { type EntryCode, type ClosureMemo, createClosureMemo, withoutStringContent, loadResolution, sourceOf, scopeFor, matchOf, closureEdges } from "./command-classes-and-declarations/closure-scope-reading.ts";
export type { Classification, Section, ClosesReference, ClosesDeclaration, JobCapabilities } from "./command-classes-and-declarations/result-and-capability-types.ts";
export { resourcePatternsFrom, FLEET_LAB_PATTERNS, NAMED_NOT_INVOKED, untrimmedFleetMention, declaredFleetAnswer, fleetOrLabAcceptance, declarationDisagreement } from "./command-classes-and-declarations/fleet-and-lab-routing.ts";
export { isDeclarationLine, handRunDeclaration, handRunEvidence, isSectionHeaderLine } from "./command-classes-and-declarations/body-declaration-lines.ts";
export { ENV_ASSIGNMENT, tokenRefusal, needsToken, firstRealToken, jobCapabilities, hasFullHistoryDeclaration, LEADING_CD, stripLeadingCd } from "./command-classes-and-declarations/command-token-refusals.ts";
export { createClosureMemo } from "./command-classes-and-declarations/closure-scope-reading.ts";
export type { StatementFacts, ClosureMemo } from "./command-classes-and-declarations/closure-scope-reading.ts";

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
export function commandExists(token: string): boolean {
  const isExecutableFile = (path: string) => {
    try {
      return (statSync(path).mode & EXECUTE_BITS) !== 0;
    } catch {
      return false;
    }
  };
  if (token.includes("/")) return isExecutableFile(token);
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  return dirs.some((dir) => isExecutableFile(join(dir, token)));
}

/**
 * `fleet` is false on every GitHub-hosted runner, which has no Windows worker. `token` is false for this job alone, which executes an untrusted PR body's own commands, so a future caller in another job needs its own value. `history` is the one axis a PR controls, through `History: full`.
 */
export const FULL_CAPABILITIES =
  ({ history: true, token: true, fleet: true, corpus: true } as JobCapabilities);

/**
 * The marker is found anywhere in the file, since test files often carry long doc-comment headers.
 */
const REQUIRES_HEADER = /^\/\/\s*requires:\s*(.+)$/m;

/**
 * An unrecognised word is never dropped, since a mistyped requirement would then read as needing nothing, a silent pass. Unknown words are judged by `unmetRequirements`, not here.
 * @param text the test file's text
 */
export function testFileRequirements(text: string): string[] {
  const match = REQUIRES_HEADER.exec(text);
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
 * The spawns that a `token` charge recognises by a string `gh` target. The no-token check reads the same list plus the spellings a declaration must also answer for, so the charged set cannot grow past it.
 */
const CHARGED_SPAWNS = ["execFileSync", "execSync", "execFile", "spawnSync", "spawn", "run"];

const DECLARED_SPAWNS = [...CHARGED_SPAWNS, "npmCliInvocation"];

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
    [new RegExp(`\\b${fingerprint("GH_TO", "KEN")}\\b`), "token"],
    [/\brunsRoot\s*\(/, "corpus", "code"],
    [new RegExp(`\\b(?:${fingerprint("RUNS_R", "OOT")}|${fingerprint("A11Y_RUNS_R", "OOT")})\\b`), "corpus"],
    [new RegExp(fingerprint("--is-shallow-repo", "sitory") + "\\b"), "history"],
  ] as [RegExp, "token" | "corpus" | "history", "code"?][]);

/**
 * A block-comment declaration is read too, not silently ignored, so a file declaring in a JSDoc header is still checked. A declaration indented deeper than column 0 sits in a nested comment and is refused.
 */
const NO_TOKEN_CANDIDATE = /^[ \t]*(?:\/\/|\/\*+|\*)[ \t]*no-token\b/i;

const NO_TOKEN_LINE_DECLARATION = /^\/\/[ \t]*no-token:[ \t]*(\S+)(?:[ \t]+--[ \t].*)?[ \t]*$/;

const NO_TOKEN_BLOCK_DECLARATION = /^(?:\/\*\*?| \*)[ \t]*no-token:[ \t]*((?:(?!\*\/)\S)+)(?:[ \t]+--[ \t](?:(?!\*\/).)*)?(?:[ \t]*\*\/)?[ \t]*$/;

/**
 * A hit found by the fallback full-text scan carries `noParser` and may be a sentence in a string rather than a read.
 */
export type ClosureHit = { requirement: "token" | "corpus" | "history", file: string, line: number, chain: string[], wrongDeclaration?: boolean, malformedDeclaration?: boolean,
  noParser?: string };

/**
 * It is the derived counterpart to `unmetRequirements`, which sees only what a header declared.
 * @param entry the entry file
 * @param capabilities what this job can do
 */
export function unmetClosureRequirements(entry: string, capabilities: JobCapabilities): { requirement: string; message: string; }[] {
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
  return `${entryLabel} requires ${requirement} via ${hops.join(" → ")} → ${fileLabel}:${line}${suffix}`
    + noTokenRemedy(hit, hops);
}

function refusalSuffix(hit: ClosureHit): string {
  const fileLabel = basename(hit.file);
  if (hit.malformedDeclaration) {
    return ` -- ${fileLabel}:${hit.line} is not a \`// no-token:\` declaration: the name must end the line, or be followed by `
      + "\" -- <reason>\"; refusing rather than ignoring it";
  }
  if (hit.wrongDeclaration) return wrongDeclarationSuffix(hit.requirement, fileLabel);
  return noParserNote(hit.noParser);
}

function wrongDeclarationSuffix(requirement: string, fileLabel: string): string {
  return requirement === "token"
    ? ` -- ${fileLabel} declares \`// no-token:\` a function its own code DOES call or spawn; refusing rather than `
      + "trusting an unverified claim"
    : ` -- ${fileLabel} declares \`// writes:\` a path its own code does not bear out; refusing rather `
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
 * The refusal names the way out as well as the fault. The remedy is offered only when the entry's own code confirms it, since advice a reader cannot follow is worse than none. Whether reaching the tool is part of what the file tests cannot be checked mechanically, so the message asks that question, because a remedy offered without that exception gets taken under a red CI. Token only, since `// writes:` is checked per file and this sentence would be wrong about where it goes.
 * @param hit the closure hit being explained
 * @param hit.requirement the requirement the hit names
 * @param hit.chain the files from the entry down to the hit
 * @param hit.wrongDeclaration whether the file's own declaration was wrong
 * @param hit.malformedDeclaration whether a declaration line could not be read
 * @param hops the names of the files the chain crosses
 */
function noTokenRemedy(hit: { requirement: string; chain: string[]; wrongDeclaration?: boolean; malformedDeclaration?: boolean; }, hops: string[]): string {
  if (hit.requirement !== "token" || hit.wrongDeclaration || hit.malformedDeclaration) return "";
  const fn = hops[hops.length - 1];
  if (!fn || !isFile(hit.chain[0]) || !noTokenRemedyHolds(hit.chain[0], fn)) return "";
  return `. This file never calls \`${fn}\` itself, so if every input it passes is injected AND reaching `
    + `\`${fn}\` is not part of what this file tests, it may declare \`// no-token: ${fn}\` on its first `
    + "line -- #827's mechanism, verified against this file's own code rather than trusted. A CONSUMER "
    + `assertion reaches \`${fn}\` ON PURPOSE, and declaring otherwise makes it a unit test wearing a `
    + "consumer test's name";
}

function noTokenRemedyHolds(entry: string, fn: string): boolean {
  const text = readFileSync(entry, "utf8");
  return noTokenHeaders(text).length === 0 && noTokenDeclarationHolds({ codeOnly: blankComments(text), fileName: entry }, fn);
}

/**
 * A directory is no entry to walk, as a missing path is, since reading a directory throws. A missing path answers false rather than throwing.
 * @param path the path to test
 */
export function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

/**
 * Does the entry's own code never call the function it declares it does not need? It looks for a real call shape, never a bare mention. It is shallow: it proves the declaring file's own text does not call it, not that nothing it calls does. A declared command is used by being spawned as well as called, so the name as the whole quoted first argument of a spawn counts as a use. A call spelled inside a string is a mention, since a spawn's command is itself a string.
 * @param entry the entry's code and file name
 * @param calleeName the function the file declares it does not call
 * @param memo the parse and scan state shared by the caller
 */
function noTokenDeclarationHolds(entry: EntryCode, calleeName: string, memo: ClosureMemo = createClosureMemo()) {
  const outsideStrings = withoutStringContent(entry, memo);
  const called = new RegExp(`\\b${calleeName}\\s*\\(`).test(outsideStrings);
  const spawns = entry.codeOnly.matchAll(new RegExp(`\\b(?:${DECLARED_SPAWNS.join("|")})\\s*\\(\\s*(['"\`])${calleeName}\\1`, "g"));
  return !called && ![...spawns].some((spawn) => outsideStrings[spawn.index] !== " ");
}

/**
 * Every line that starts like a `// no-token:` declaration, or its block-comment form, with the name it declares, or `fn: null` when it cannot be read as one. Such a line is refused at its own line rather than ignored, since an ignored declaration would be refused later with a remedy its author reads as done.
 * @param text the file's text
 */
function noTokenHeaders(text: string): { line: number; fn: string | null; }[] {
  return text.split("\n").flatMap((raw, lineIndex) => {
    if (!NO_TOKEN_CANDIDATE.test(raw)) return [];
    const line = raw.replace(/\r$/, "");
    const match = NO_TOKEN_LINE_DECLARATION.exec(line) ?? NO_TOKEN_BLOCK_DECLARATION.exec(line);
    return [{ line: lineIndex + 1, fn: match ? match[1] : null }];
  });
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
 * A `corpus` hit is checked against that same file's own `// writes:` declaration first, so a verified write is skipped and a declaration the code does not bear out is recorded with `wrongDeclaration`. The whole file's text is scanned, so a test that imports one export is charged for every spawn in the file. A `token` declaration is therefore checked once against the entry itself, since its risky call lives in an imported file the test does not control.
 *
 * The entry is scanned whole, but an imported module only at its top level, because importing runs only that. Only the corpus is charged this way: `token` has the same over-charge, and the `// no-token:` declarations exist to work around it, so widening it would change their behaviour. A corpus hit depends on the parser, since the parser decides what string content and unreached bodies count, while `token` and `history` read the text whole. A file already scanned is scanned again only with the names not yet seen, so the order imports are met in can never hide a reachable body.
 * @param entry absolute path to the entry file
 * @param memo shared across entries by a caller scanning a tree that is not changing under it
 */
export function deriveClosureRequirements(entry: string, memo: ClosureMemo = createClosureMemo()): ClosureHit[] {
  const { exemptToken, refused } = entryTokenDeclaration(entry, memo);
  const scan: ClosureScan = { entry, memo, found: new Map<string, ClosureHit>(), exempt: new Set<string>(exemptToken ? ["token"] : []), seen: new Map<string, Set<string>>() };
  if (refused) scan.found.set("token", refused);
  walkClosure(scan, { file: entry, chain: [], names: new Set<string>() });
  memo.visited.set(entry, new Set(scan.seen.keys()));
  return [...scan.found.values()];
}

/**
 * What one closure scan keeps while it walks: what it has found, which requirements its declarations have already exempted, and the names each file was scanned with.
 */
type ClosureScan = { entry: string; memo: ClosureMemo; found: Map<string, ClosureHit>; exempt: Set<string>; seen: Map<string, Set<string>>; };

type ScopeReach = { scope: string; codeScope: string; matches: Map<number, RegExpExecArray | null>; };

type UnplacedHit = { requirement: "token" | "corpus" | "history"; file: string; text: string; codeOnly: string; match: RegExpExecArray; chain: string[]; };

function walkClosure(scan: ClosureScan, { file, chain, names }: { file: string; chain: string[]; names: Set<string>; }): void {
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

function matchRequirementPatterns(scan: ClosureScan, here: { file: string; text: string; codeOnly: string; reach: ScopeReach; chain: string[]; }): void {
  CLOSURE_REQUIREMENT_PATTERNS.forEach(([pattern, requirement, subject], index) => {
    if (scan.found.has(requirement) || scan.exempt.has(requirement)) return;
    const matchedText = requirement !== "corpus" ? here.codeOnly : subject === "code" ? here.reach.codeScope : here.reach.scope;
    const match = matchOf(here.reach, { index, pattern, text: matchedText });
    if (match) recordClosureHit(scan, { requirement, file: here.file, text: here.text, codeOnly: here.codeOnly, match, chain: here.chain });
  });
}

function recordClosureHit(scan: ClosureScan, hit: UnplacedHit): void {
  const located: ClosureHit = { requirement: hit.requirement, file: hit.file, line: lineNumberOf(hit.text, hit.match.index), chain: hit.chain };
  if (hit.requirement === "corpus") recordCorpusHit(scan, located, hit);
  else scan.found.set(hit.requirement, located);
}

function recordCorpusHit(scan: ClosureScan, located: ClosureHit, hit: { text: string; codeOnly: string; }): void {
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

function entryTokenDeclaration(entry: string, memo: ClosureMemo): { exemptToken: boolean; refused: ClosureHit | null; } {
  if (!isFile(entry)) return { exemptToken: false, refused: null };
  const entryText = readFileSync(entry, "utf8");
  const entryCodeOnly = blankComments(entryText);
  const headers = noTokenHeaders(entryText);
  const unreadable = headers.find((h) => h.fn === null);
  const wrong = headers.find((h) => h.fn !== null && !noTokenDeclarationHolds({ codeOnly: entryCodeOnly, fileName: entry }, h.fn, memo));
  if (unreadable) return { exemptToken: false, refused: { requirement: "token", file: entry, line: unreadable.line, chain: [entry], malformedDeclaration: true } };
  if (wrong) return { exemptToken: false, refused: { requirement: "token", file: entry, line: wrong.line, chain: [entry], wrongDeclaration: true } };
  return { exemptToken: headers.length > 0, refused: null };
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
  return requirements.filter((req) => (capabilities as Record<string, boolean>)[req] !== true);
}

/**
 * The package.json scripts that run a whole suite, longest first so the alternation matches `test:all` rather than `test`. It is a literal list, not derived: other `test:*` scripts run other trees or have no fixed glob, so deriving it would widen silently. The acceptance-commands test pins it to `package.json`.
 */
export const SUITE_SCRIPTS = ["test:ts", "test:org", "test:all", "test"];

/**
 * The lookahead rather than `\b`, since `\b` after `test` would match `test:python`, a different population. It is global and read with `matchAll` only, since `exec` carries `lastIndex` between calls and a chained command would be read from the middle.
 */
export const SUITE_COMMAND = new RegExp(
  `(?:^|&&|\\|\\||;)\\s*p?npm\\s+(?:run\\s+)?(${SUITE_SCRIPTS.join("|")})(?![:\\w-])`, "g");
