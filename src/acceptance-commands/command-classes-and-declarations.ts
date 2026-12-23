import { extractLabeledSection } from "../region-paths.ts";
import { readFileSync, statSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { blankComments } from "../lib/blank-comments.ts";
import { localImports, importedNamesFor } from "../lib/local-import-closure.ts";
import { toolImports } from "../lib/installed-tool-imports.ts";
import { tryResolveTypescript, type TypescriptResolution } from "../lib/resolve-typescript.ts";
import { RESOURCES, FLEET_QUESTION, ACCEPTANCE_FIELD } from "../project-vocabulary.ts";

export type Classification = { verdict: "runnable" } | { verdict: "refused", reason: string } | { verdict: "prose", reason: string };
export type Section = { kind: "missing" } | { kind: "none", reason: string } | { kind: "commands", commands: string[] } | { kind: "duplicate", occurrences: { line: number, text: string }[] };
/** one row a body names: `repo` is `owner/name`, or null for a bare `#N` (the PR's own repository's) */
export type ClosesReference = { repo: string | null, number: number };
export type ClosesDeclaration = { kind: "missing" } | { kind: "malformed", detail: string } | { kind: "none", reason: string } | { kind: "closes", numbers: number[], references?: ClosesReference[] };
/**
 * `corpus` is optional so that capabilities literals predating it still type-check. An absent key reads as unmet, never as granted.
 */
export type JobCapabilities = { history: boolean, token: boolean, fleet: boolean, corpus?: boolean };

/**
 * Derives the two working lists from a project's resource declaration. It takes `resources` as a parameter, so a test can derive a fixture project's own lists, an empty one included, without swapping the import-time `RESOURCES`.
 * @param resources the project's resource declarations, each with its pattern, its reason and whether it names a thing
 */
export function resourcePatternsFrom(resources: readonly { pattern: RegExp; reason: string; named: boolean; }[]): { patterns: [RegExp, string][]; namedNotInvoked: Set<RegExp>; } {
  return {
    patterns: resources.map(({ pattern, reason }) => [pattern, reason]),
    namedNotInvoked: new Set(resources.filter((resource) => resource.named).map((resource) => resource.pattern)),
  };
}

/**
 * The resource ban the role files below `ceo` and `orchestrator` carry verbatim, so a GitHub-hosted runner is not one of its exceptions. A named entry names a thing, which a test may also name in prose, so it is read outside bullet prose only; an invocation reads the whole section.
 */
export const { patterns: FLEET_LAB_PATTERNS, namedNotInvoked: NAMED_NOT_INVOKED } = resourcePatternsFrom(RESOURCES);

/**
 * Only the `**Not in scope:**` label is named, because it is the one bold spelling the bodies use, and a named list is what makes trimming on it safe. How far the paragraph reaches is derived, as a bullet's extent is.
 */
const SCOPE_DISCLAIMER = /^\s*\*\*not in scope\b/i;

/**
 * What a declared No does not silence. A named thing can be a test double's name, while an invocation is somebody running the command whatever the row's answer says.
 */
const INVOCATION_PATTERNS = FLEET_LAB_PATTERNS.filter(([pattern]) => !NAMED_NOT_INVOKED.has(pattern));
const NAMED_PATTERNS = FLEET_LAB_PATTERNS.filter(([pattern]) => NAMED_NOT_INVOKED.has(pattern));

/**
 * The answer is its first word, read from the fixed No/Neither and Yes/Both list, never from a guess at prose such as `Partly`. The lookahead ends the word, so `Nobody`, `Not applicable` and `No-op` do not read as No.
 */
const ANSWER_END = "(?=$|[\\s.,:;!\u2014\u2013])";
const DECLARED_NO = new RegExp(`^(?:no|neither)${ANSWER_END}`, "i");
const DECLARED_YES = new RegExp(`^(?:yes|both)${ANSWER_END}`, "i");

const DECLARED_YES_REASON = `is declared by the row itself ("${FLEET_QUESTION}?" answers Yes) to need the fleet or the lab`;

/**
 * The reason a NAMED pattern would give when it appears only in text the deriver trims, and which trim took it. `row-file` prints both, so neither trim is silent. The form is derived by re-testing the span without the disclaimer: a mention that survives is the bullet rule's. Under a declared No the declaration decides, and a numbered clause is not a bullet, so no trim is named there.
 * @param body a row body
 */
export function untrimmedFleetMention(body: string): { reason: string; form: "bullet" | "scope disclaimer"; } | null {
  const section = extractLabeledSection(body, ACCEPTANCE_FIELD);
  if (section === null || fleetOrLabAcceptance(body) !== null) return null;
  if (declaredFleetAnswer(body) === "no") return null;
  const hit = FLEET_LAB_PATTERNS.find(([pattern]) => NAMED_NOT_INVOKED.has(pattern) && pattern.test(section));
  if (!hit) return null;
  const survivesDisclaimerTrim = hit[0].test(withoutScopeDisclaimer(section));
  return { reason: hit[1], form: survivesDisclaimerTrim ? "bullet" : "scope disclaimer" };
}

/**
 * The row's own answer to "Does the acceptance need the fleet or the lab?": `"no"`, `"yes"`, or `null`. `null` means undeclared, and undeclared rows derive as they did before the declaration existed, so absence and an unreadable answer are never promoted to an answer.
 * @param body a row body
 */
export function declaredFleetAnswer(body: string): "no" | "yes" | null {
  if (typeof body !== "string") return null;
  const section = extractLabeledSection(body, FLEET_QUESTION);
  if (section === null) return null;
  const answer = section.replace(/^[\s*_`]+/, "");
  if (DECLARED_NO.test(answer)) return "no";
  return DECLARED_YES.test(answer) ? "yes" : null;
}

/**
 * Does this row's Acceptance name a fleet or lab command? The lane derivation asks, because `laneLabelsFor` derives a lane from the Region's paths and so a row whose deliverable is not a commit never carries one. The whole section is read, not the runnable lines: running a command and classifying a row are different questions over the same text.
 *
 * The list is `FLEET_LAB_PATTERNS` and is not retyped. `CORPUS_PATTERNS` is deliberately left out, since a `runs/`-reading gate is a verdict someone else must report.
 * @param body a row body
 * @returns the reason the matched command needs the fleet or lab, or null
 */
export function fleetOrLabAcceptance(body: string): string | null {
  const declared = declaredFleetAnswer(body);
  const section = extractLabeledSection(body, ACCEPTANCE_FIELD);
  const patterns = declared === "no" ? INVOCATION_PATTERNS : FLEET_LAB_PATTERNS;
  const matched = section === null ? null : patternReason(section, patterns);
  return matched ?? (declared === "yes" ? DECLARED_YES_REASON : null);
}

/**
 * @param section the Acceptance span of a row body
 * @param patterns the patterns to try, in order
 */
function patternReason(section: string, patterns: readonly [RegExp, string][]): string | null {
  const named = namedPatternText(section);
  for (const [pattern, reason] of patterns) {
    if (pattern.test(NAMED_NOT_INVOKED.has(pattern) ? named : section)) return reason;
  }
  return null;
}

/**
 * Invocation patterns still read the whole span, disclaimer included, on purpose: an invocation in a sentence is still somebody running it, and an over-routed row is one a reader can see and correct, where an under-routed one is silent.
 * @param section the Acceptance span of a row body
 */
function namedPatternText(section: string): string {
  return withoutBulletProse(withoutScopeDisclaimer(section));
}

/**
 * Where the row's answer and the patterns disagree, and which one won. The disagreement is the finding, which used to be resolved silently in the pattern's favour. Under a No, the raw span is searched, since a mention the bullet or disclaimer trim would swallow is still worth naming.
 * @param body a row body
 */
export function declarationDisagreement(body: string): { declared: "no" | "yes"; routed: boolean; reason: string | null; } | null {
  const declared = declaredFleetAnswer(body);
  if (declared === null) return null;
  const section = extractLabeledSection(body, ACCEPTANCE_FIELD);
  if (declared === "yes") {
    return section !== null && patternReason(section, FLEET_LAB_PATTERNS) !== null
      ? null : { declared, routed: true, reason: null };
  }
  if (section === null) return null;
  const invocation = patternReason(section, INVOCATION_PATTERNS);
  if (invocation !== null) return { declared, routed: true, reason: invocation };
  const silenced = NAMED_PATTERNS.find(([pattern]) => pattern.test(section));
  return silenced ? { declared, routed: false, reason: silenced[1] } : null;
}

/**
 * The paragraph starting at the disclaimer label ends where a lazy Markdown block ends, so a numbered clause after it is still read. A row stating a real hardware dependency still routes; only the paragraph saying the work is out does not.
 * @param section the Acceptance span of a row body
 */
function withoutScopeDisclaimer(section: string): string {
  return withoutLazyBlocks(section, SCOPE_DISCLAIMER);
}

/**
 * A fence, opening or closing, ends the block, so the line after a closing fence is not the bullet's continuation.
 * @param section the text to trim
 * @param marker the line that opens a block to remove
 */
function withoutLazyBlocks(section: string, marker: RegExp): string {
  let inFence = false;
  let block = { open: false, afterBlank: false };
  return section.split(/\r\n|\r|\n/).filter((line) => {
    const isFence = /^\s*(```|~~~)/.test(line);
    if (isFence) inFence = !inFence;
    if (isFence) block.open = false;
    if (inFence || isFence) return true;
    if (marker.test(line)) { block = { open: true, afterBlank: false }; return false; }
    if (line.trim() === "") { block.afterBlank = block.open; return true; }
    if (block.open && !endsLazyBlock(line, block)) return false;
    block.open = false;
    return true;
  }).join("\n");
}

/**
 * Only bullets are trimmed, because in this repo a bullet describes a test, while what the Acceptance does lives in the fence, in a numbered clause or in a plain sentence, and all of those are still read. A bullet that really does the work is missed, so the fix is to write that step as a numbered clause.
 * @param section the Acceptance span of a row body
 */
function withoutBulletProse(section: string): string {
  return withoutLazyBlocks(section, /^\s*[-*+]\s/);
}

/**
 * Does `line` end the lazily continued block above it? The whole block is prose, not only its marker line, so an indented continuation stays in it. One function serves both the bullet and the disclaimer trim, since it is one Markdown rule and two copies could drift.
 * @param line a non-blank line outside any fence
 * @param state the block being read
 * @param state.afterBlank whether a blank line comes just before this line
 */
function endsLazyBlock(line: string, { afterBlank }: { afterBlank: boolean; }) {
  if (/^\s/.test(line)) return false;
  return afterBlank || /^(\d+[.)]\s|#)/.test(line);
}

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
 * A leading `VAR=value` assignment is not the command, so the executable check must look past it, or real commands would misclassify as prose.
 */
export const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;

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
 * A bare line that tells this PR's checkout to deepen before anything else runs. Bold is accepted, as it is for the other field markers, since a bold `**History: full**` would otherwise be taken as a command. It is anchored at both ends, so a command such as `node scripts/x.mjs --History: full-run` stays a command.
 */
const HISTORY_FULL_PATTERN = /^\s*(?:\*\*|__)?History:\s*full(?:\*\*|__)?\s*$/im;

/**
 * A near-miss such as `History: shallow` is neither honoured nor a command, since taking it as one would refuse something the author did not do.
 */
const HISTORY_ISH_PATTERN = /^\s*(?:\*\*|__)?History\s*:/i;

/**
 * The `Hand-run:` declaration is a body field, since the PR body is where `pr-open` reads it and no template applies there. A reason is required, because who runs the command and why a runner cannot is what a reader needs, and a bare form would become the flag people add to turn a red check green. Only horizontal whitespace is allowed, since `\s` matches a newline and would let the pattern capture a following fenced command.
 */
const HAND_RUN_PATTERN = /^[^\S\r\n]*(?:\*\*|__)?Hand-run:[^\S\r\n]*(?:\*\*|__)?[^\S\r\n]*(\S[^\r\n]*?)[^\S\r\n]*$/im;

/**
 * A near-miss such as a bare `Hand-run:` is neither honoured nor a command, for the same reason as a near-miss `History:`.
 */
const HAND_RUN_ISH_PATTERN = /^\s*(?:\*\*|__)?Hand-run\s*:/i;

/**
 * Is this line a declaration rather than a command, recognised or near-miss? One function keeps the caller's complexity within the gate.
 * @param trimmed the line, trimmed
 */
export function isDeclarationLine(trimmed: string): boolean {
  return isHistoryDeclarationLine(trimmed) || isHandRunDeclarationLine(trimmed);
}

/**
 * @param trimmed the line, trimmed
 */
function isHandRunDeclarationLine(trimmed: string) {
  return HAND_RUN_PATTERN.test(trimmed) || HAND_RUN_ISH_PATTERN.test(trimmed);
}

/**
 * A recognised declaration is honoured from the whole body, so taking it as a command is pure loss. A near-miss must not also end the scan as a command, since that would report every command as refused and hide the real refusal.
 * @param trimmed the line, trimmed
 */
function isHistoryDeclarationLine(trimmed: string): boolean {
  return HISTORY_FULL_PATTERN.test(trimmed) || HISTORY_ISH_PATTERN.test(trimmed);
}

/**
 * The reason the Acceptance is run by hand, or null. It is returned rather than a boolean, because every message this declaration produces quotes it.
 *
 * The capture is greedy and a trailing marker is trimmed, since a lazy capture would eat a reason that ends in emphasis. The emptiness test is on the normalized reason, since `**Hand-run: **` matches and the strip empties it; two readers would otherwise disagree about one body, so an empty reason counts as no declaration.
 * @param body the row or PR body
 */
export function handRunDeclaration(body: string | null | undefined): string | null {
  const match = HAND_RUN_PATTERN.exec(body ?? "");
  if (!match) return null;
  const reason = match[1].replace(/\s*(?:\*\*|__)\s*$/, "").trim();
  return reason === "" ? null : reason;
}

/**
 * The output a declared hand-run asserts somebody produced: the text under the body's `Hand-run output` section, or null when there is none. Only the presence of text under the heading is checked. Nothing in this job holds the credential to re-run the command, and matching the command string would refuse correct pastes and pass empty ones.
 *
 * Every heading is read, not only the first, because two pasted runs are not a question of which one to run. A section ends at the next markdown heading or another field's bare header.
 * @param body the row or PR body
 */
export function handRunEvidence(body: string | null | undefined): string | null {
  const lines = String(body ?? "").split(/\r\n|\r|\n/);
  let inside = false;
  const collected = lines.flatMap((line) => {
    const trimmed = line.trim();
    const header = handRunOutputHeader(trimmed);
    if (header.matched) {
      inside = true;
      return header.inline === "" ? [] : [header.inline];
    }
    const endsSection = inside && (/^#{1,6}\s/.test(trimmed) || isSectionHeaderLine(trimmed));
    if (endsSection) inside = false;
    return inside ? [line] : [];
  });
  const text = collected.join("\n");
  return pastedSomething(text) ? text.trim() : null;
}

/**
 * Both the heading and the bold plain form are accepted, since an unrecognised spelling would read as a refusal about something the author did not do.
 */
const HAND_RUN_OUTPUT_HEADING = /^#{1,6}\s+Hand-run\s+output\b/i;
const HAND_RUN_OUTPUT_PLAIN = /^(?:\*\*|__)?Hand-run\s+output:(?:\*\*|__)?/i;

/**
 * Is this line the evidence section's header, and does it carry evidence on its own line? A heading's trailing text is a title, not content, so a dated heading is not its own evidence. The plain form's colon is required, so anything after it is content.
 * @param trimmed the line, trimmed
 */
function handRunOutputHeader(trimmed: string): { matched: boolean; inline: string; } {
  if (HAND_RUN_OUTPUT_HEADING.test(trimmed)) return { matched: true, inline: "" };
  const plain = HAND_RUN_OUTPUT_PLAIN.exec(trimmed);
  if (!plain) return { matched: false, inline: "" };
  return { matched: true, inline: trimmed.slice(plain[0].length).replace(/(?:\*\*|__)\s*$/, "").trim() };
}

/**
 * Is there anything under the heading that a human typed? Fences and HTML comments are not content: a heading over an empty fence, or over a template's hidden guidance, has pasted nothing.
 * @param text the text under the heading
 */
function pastedSomething(text: string): boolean {
  return text.replace(/<!--[\s\S]*?-->/g, "").split(/\r\n|\r|\n/)
    .some((line) => line.trim() !== "" && !line.trim().startsWith("```"));
}

/**
 * The `token` refusal for a command, or null when this job can honestly attempt it. It is extracted from `classifyCommand`, which sits at the complexity gate.
 * @param command the command line
 * @param capabilities what this job can do
 * @param section the section the command was read from
 */
export function tokenRefusal(command: string, capabilities: JobCapabilities, section?: "ACCEPTANCE" | "REFUTATION"): Classification | null {
  if (capabilities.token || !needsToken(command)) return null;
  return { verdict: "refused", reason: noTokenReason(command, section) };
}

/**
 * Does this command need a GitHub credential to be anything but an error? It judges the command string alone. It compares the first real token, never a substring, since `gh` inside a path or a branch name is not the command. A script that spawns `gh` deeper is the closure walk's question.
 * @param command the command line
 */
export function needsToken(command: string): boolean {
  const token = firstRealToken(command);
  return token !== undefined && token.replace(/^['"]|['"]$/g, "") === "gh";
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
export function hasFullHistoryDeclaration(body: string | null | undefined): boolean {
  return HISTORY_FULL_PATTERN.test(body ?? "");
}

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
 * `typescript` is loaded only when a closure is actually scanned. A static import would break the entries that run before `pnpm install`, where a package specifier fails. When no parser is available the fallback over-charges, which is the safe direction for a guard whose other failure would run a test reading `runs/`. `acorn` is not used, because it resolves here only as another package's transitive dependency.
 */
let typescriptResolution: TypescriptResolution | undefined = undefined;

export type StatementFacts = { identifiers: string[], isGuard: boolean, functionName: string | null, isFunction: boolean };
/**
 * What `referencedNames` needs of each top-level statement, read off the tree once per parse, since `reachableScope` asks again at every step of its fixpoint. It is keyed on the parsed source, so a changed file can never read an old answer. Import and export declarations are not counted here: they bind or list a name and run nothing.
 */
const statementFacts: WeakMap<import("typescript").SourceFile, StatementFacts[]> = new WeakMap();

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
 * `visited` is every file each entry's walk read, so an entry's answer can only change if one of those did, which is what lets a caller reuse it. `parser` is the answer to use instead of resolving `typescript` from this process's cwd, for a caller that knows it has none.
 */
export type ClosureMemo = { sources: Map<string, { text: string, codeOnly: string }>, parsed: Map<string, import("typescript").SourceFile>, scopes: Map<string, { scope: string, codeScope: string, referenced: Set<string> | null, matches: Map<number, RegExpExecArray | null> }>, edges: Map<string, { target: string, names: Set<string> }[]>, visited: Map<string, Set<string>>,
  parser?: TypescriptResolution };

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
  const { requirement, file, line, chain, wrongDeclaration, malformedDeclaration, noParser } = hit;
  const entryLabel = basename(chain[0]);
  const fileLabel = basename(file);
  const suffix = malformedDeclaration
    ? ` -- ${fileLabel}:${line} is not a \`// no-token:\` declaration: the name must end the line, or be followed by `
      + "\" -- <reason>\"; refusing rather than ignoring it"
    : wrongDeclaration && requirement === "token"
    ? ` -- ${fileLabel} declares \`// no-token:\` a function its own code DOES call or spawn; refusing rather than `
      + "trusting an unverified claim"
    : wrongDeclaration
    ? ` -- ${fileLabel} declares \`// writes:\` a path its own code does not bear out; refusing rather `
      + "than trusting an unverified claim"
    : noParserNote(noParser);
  if (chain.length <= 1) return `${entryLabel} requires ${requirement}, at ${fileLabel}:${line}${suffix}`;
  const hops = [];
  for (let hopIndex = 0; hopIndex < chain.length - 1; hopIndex++) {
    const names = importedNamesFor(chain[hopIndex], chain[hopIndex + 1]);
    hops.push(names[0] ?? basename(chain[hopIndex + 1]));
  }
  return `${entryLabel} requires ${requirement} via ${hops.join(" → ")} → ${fileLabel}:${line}${suffix}`
    + noTokenRemedy(hit, hops);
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
  const entry = hit.chain[0];
  if (!fn || !isFile(entry)) return "";
  const text = readFileSync(entry, "utf8");
  if (noTokenHeaders(text).length > 0) return "";
  if (!noTokenDeclarationHolds({ codeOnly: blankComments(text), fileName: entry }, fn)) return "";
  return `. This file never calls \`${fn}\` itself, so if every input it passes is injected AND reaching `
    + `\`${fn}\` is not part of what this file tests, it may declare \`// no-token: ${fn}\` on its first `
    + "line -- #827's mechanism, verified against this file's own code rather than trusted. A CONSUMER "
    + `assertion reaches \`${fn}\` ON PURPOSE, and declaring otherwise makes it a unit test wearing a `
    + "consumer test's name";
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

/** An entry's text with its comments blanked, and the file it is: the name says which grammar (`.tsx`, say) the parser reads it by. */
type EntryCode = Readonly<{ codeOnly: string; fileName: string; }>;

/**
 * Blanks the content of the entry's strings, using the parser the memo holds. With no parser it is left whole, so a call in a string reads as a use, the safe direction.
 * @param entry the entry's code and file name
 * @param entry.codeOnly the entry's text with comments blanked
 * @param entry.fileName the entry's file name, which says which grammar its parser reads
 * @param memo the parse and scan state shared by the caller
 */
function withoutStringContent({ codeOnly, fileName }: EntryCode, memo: ClosureMemo): string {
  const { typescript: ts } = loadResolution(memo);
  return ts === null ? codeOnly : blankStringContent(ts, parsedSource(memo, ts, fileName, codeOnly), codeOnly);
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
  const found: Map<string, ClosureHit> = new Map();
  let exemptCorpus = false;
  const { exemptToken, refused } = entryTokenDeclaration(entry, memo);
  if (refused) found.set("token", refused);
  const recordHit = ({ requirement, file, text, codeOnly, match, chain }: {
          requirement: "token" | "corpus" | "history"; file: string; text: string; codeOnly: string;
          match: RegExpExecArray; chain: string[];
      }) => {
    const hit = { requirement, file, line: lineNumberOf(text, match.index), chain };
    if (requirement !== "corpus") { found.set(requirement, hit); return; }
    const writesPath = declaredWritePath(text);
    const { rejected } = loadResolution(memo);
    if (writesPath === null) { found.set(requirement, rejected === null ? hit : { ...hit, noParser: rejected }); return; }
    if (writeDeclarationHolds(codeOnly, writesPath)) { exemptCorpus = true; return; }
    found.set(requirement, { ...hit, wrongDeclaration: true });
  };
  const walk = (file: string, chain: string[], seen: Map<string, Set<string>>, names: Set<string>) => {
    const prior = seen.get(file);
    const nothingToScan = (prior && [...names].every((name) => prior.has(name))) || !isFile(file);
    if (nothingToScan) return;
    const union = new Set([...(prior ?? []), ...names]);
    seen.set(file, union);
    const { text, codeOnly } = sourceOf(memo, file);
    const reach = scopeFor(memo, { file, codeOnly, names: union, isEntry: file === entry });
    const hereChain = [...chain, file];
    CLOSURE_REQUIREMENT_PATTERNS.forEach(([pattern, requirement, subject], index) => {
      const isSatisfied = found.has(requirement) || (requirement === "corpus" && exemptCorpus)
        || (requirement === "token" && exemptToken);
      if (isSatisfied) return;
      const matchedText = requirement !== "corpus" ? codeOnly : subject === "code" ? reach.codeScope : reach.scope;
      const match = matchOf(reach, { index, pattern, text: matchedText });
      if (match) recordHit({ requirement, file, text, codeOnly, match, chain: hereChain });
    });
    for (const { target, names: edgeNames } of closureEdges(file, reach.referenced, memo)) walk(target, hereChain, seen, edgeNames);
  };
  const seen = new Map();
  walk(entry, [], seen, new Set());
  memo.visited.set(entry, new Set(seen.keys()));
  return [...found.values()];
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

function sourceOf(memo: ClosureMemo, file: string): { text: string; codeOnly: string; } {
  const held = memo.sources.get(file);
  if (held !== undefined) return held;
  const text = readFileSync(file, "utf8");
  const read = { text, codeOnly: blankComments(text) };
  memo.sources.set(file, read);
  return read;
}

function loadResolution(memo: ClosureMemo): TypescriptResolution {
  if (memo.parser !== undefined) return memo.parser;
  typescriptResolution ??= tryResolveTypescript();
  return typescriptResolution;
}

/**
 * A memo holds the per-file results for as long as the caller says the tree is not changing, so a scan of many entries does not reparse the same modules. It is passed, never global, since a module-level cache would answer for the old text when a fixture is rewritten. Scopes are keyed by what decides them, not by the entry that asked.
 * @param options the memo's options
 * @param options.parser the parser to use instead of resolving `typescript`, if the caller already knows it
 */
export function createClosureMemo({ parser }: { parser?: TypescriptResolution; } = {}): ClosureMemo {
  return { sources: new Map(), parsed: new Map(), scopes: new Map(), edges: new Map(), visited: new Map(), ...(parser === undefined ? {} : { parser }) };
}

/**
 * Two entries that reach the same module by the same names share one answer, and that sharing is the whole saving.
 * @param memo the memo the answer is kept in
 * @param visit the file being scanned
 * @param visit.file the file's path
 * @param visit.codeOnly the file's text with comments blanked
 * @param visit.names the names reached in the file
 * @param visit.isEntry whether the file is the entry
 */
function scopeFor(memo: ClosureMemo, { file, codeOnly, names, isEntry }: { file: string; codeOnly: string; names: Set<string>; isEntry: boolean; }) {
  const key = `${isEntry ? "entry" : "module"}\0${file}\0${[...names].sort().join(",")}`;
  let held = memo.scopes.get(key);
  if (held === undefined) {
    held = { ...(isEntry ? entryScope(codeOnly, file, memo) : reachableScope(codeOnly, file, names, memo)), matches: new Map() };
    memo.scopes.set(key, held);
  }
  return held;
}

/**
 * The entry is scanned whole, so its `referenced` set is every identifier in it. Without a parser there is nothing to read.
 * @param codeOnly the entry's text with comments blanked
 * @param fileName the entry's file name
 * @param memo the memo the parse is kept in
 */
function entryScope(codeOnly: string, fileName: string, memo: ClosureMemo): { scope: string; codeScope: string; referenced: Set<string> | null; } {
  const { typescript: ts } = loadResolution(memo);
  if (ts === null) return { scope: codeOnly, codeScope: codeOnly, referenced: null };
  const source = parsedSource(memo, ts, fileName, codeOnly);
  return { scope: codeOnly, codeScope: blankStringContent(ts, source, codeOnly), referenced: referencedNames(ts, source, null) };
}

/**
 * Parsed once per file and kept in the memo. It has no parent pointers, since nothing here walks upward.
 * @param memo the memo the parse is kept in
 * @param ts the TypeScript module
 * @param file the file's name
 * @param codeOnly the file's text with comments blanked
 */
function parsedSource(memo: ClosureMemo, ts: typeof import("typescript"), file: string, codeOnly: string) {
  let source = memo.parsed.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(file, codeOnly, ts.ScriptTarget.Latest, false);
    memo.parsed.set(file, source);
  }
  return source;
}

/**
 * @param ts the TypeScript module
 * @param source the parsed file
 * @param kept the names reached in the file, or null for the entry, where all of it runs
 */
function referencedNames(ts: typeof import("typescript"), source: import("typescript").SourceFile, kept: Set<string> | null): Set<string> {
  const scanned = topLevelStatements(ts, source).filter((statement) => isScanned(statement, kept));
  return new Set(scanned.flatMap(({ identifiers }) => [...identifiers]));
}

function isScanned({ isGuard, functionName, isFunction }: StatementFacts, kept: Set<string> | null): boolean {
  if (kept === null) return true;
  if (isGuard) return false;
  return !isFunction || (functionName !== null && kept.has(functionName));
}

function topLevelStatements(ts: typeof import("typescript"), source: import("typescript").SourceFile) {
  const held = statementFacts.get(source);
  if (held !== undefined) return held;
  const facts: StatementFacts[] = [];
  ts.forEachChild(source, (statement) => {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) return;
    const identifiers: string[] = [];
    const collect = (node: import("typescript").Node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
      if (ts.isIdentifier(node)) identifiers.push(node.text);
      ts.forEachChild(node, collect);
    };
    collect(statement);
    const isFunction = ts.isFunctionDeclaration(statement);
    facts.push({
      identifiers, isGuard: isEntryGuard(ts, statement, source), isFunction,
      functionName: isFunction && statement.name ? statement.name.text : null,
    });
  });
  statementFacts.set(source, facts);
  return facts;
}

/**
 * A top-level `if` whose condition reads `import.meta.url` runs its body only when the module is the entry, so nothing in it is reached by an import.
 * @param ts the TypeScript module
 * @param node the top-level statement
 * @param source the parsed file
 */
function isEntryGuard(ts: typeof import("typescript"), node: import("typescript").Node, source: import("typescript").SourceFile) {
  return ts.isIfStatement(node) && node.expression.getText(source).includes("import.meta.url");
}

/**
 * A call-shaped pattern is matched on this copy, so a sentence naming `runsRoot()` inside a string is not charged as a read. Quotes and newlines are kept, so offsets and line numbers still hold, and a substitution inside a template is code and stays.
 * @param ts the TypeScript module
 * @param source the parsed file
 * @param text the file's text
 */
function blankStringContent(ts: typeof import("typescript"), source: import("typescript").SourceFile, text: string): string {
  const spans: [number, number][] = [];
  const visit = (node: import("typescript").Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) spans.push([node.getStart(source) + 1, node.getEnd() - 1]);
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) spans.push([node.getStart(source) + 1, node.getEnd() - 2]);
    else if (ts.isTemplateTail(node)) spans.push([node.getStart(source) + 1, node.getEnd() - 1]);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  let out = "";
  let from = 0;
  for (const [start, end] of spans) {
    out += text.slice(from, start) + text.slice(start, end).replace(/[^\n]/g, " ");
    from = end;
  }
  return out + text.slice(from);
}

/**
 * Only what can run is kept: the module's top level, the bodies of the names its importer uses, and any function those reach by name, grown to a fixpoint, since a kept body calling a local helper keeps the helper. Importing a name does not reach it, and neither does an import or export declaration or a top-level `if` on `import.meta.url`, the entry guard, which runs only when the file is the entry. With no parser every bound name is followed, which over-charges, the safe direction. The module is parsed rather than brace-matched, since a hand-rolled matcher fails in the direction that looks like success. Bodies are replaced by spaces of the same length, so line numbers still hold.
 * @param codeOnly the file's text, comments already stripped
 * @param fileName the file's name, for the parser's diagnostics only
 * @param imported the names the importing file's reachable code uses from this module
 * @param memo the parse is kept here, so a file reached from many entries is parsed once
 */
function reachableScope(codeOnly: string, fileName: string, imported: Set<string>, memo: ClosureMemo = createClosureMemo()): { scope: string; codeScope: string; referenced: Set<string> | null; } {
  const { typescript: ts } = loadResolution(memo);
  if (ts === null) return { scope: codeOnly, codeScope: codeOnly, referenced: null };
  const source = parsedSource(memo, ts, fileName, codeOnly);
  const kept = new Set(imported);
  for (let size = -1; size !== kept.size;) {
    size = kept.size;
    for (const name of referencedNames(ts, source, kept)) kept.add(name);
  }
  const scope = blankUnkept(ts, source, codeOnly, kept);
  return { scope, codeScope: blankStringContent(ts, source, scope), referenced: referencedNames(ts, source, kept) };
}

/**
 * Blanks every body that `kept` does not reach. A declaration is blanked whole, signature included, since `export function runsRoot() {` matches a call-shaped pattern as a real call does. An expression's body alone is blanked, since what surrounds it may be top-level code that really runs. A nested function inside a blanked body needs no separate blanking. The bodies are sliced rather than spread into a character array, since this runs once per file per set of names and the spread was the largest cost left.
 * @param ts the TypeScript module
 * @param source the parsed file
 * @param codeOnly the file's text, comments already stripped
 * @param kept the names reached, whose declarations are kept
 */
function blankUnkept(ts: typeof import("typescript"), source: import("typescript").SourceFile, codeOnly: string, kept: Set<string>): string {
  const bodies: [number, number][] = [];
  const visit = (node: import("typescript").Node) => {
    const body = (node as { body?: import("typescript").Node }).body;
    const isDeclarationWithBody = body && (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)
      || ts.isConstructorDeclaration(node) || ts.isGetAccessorDeclaration(node)
      || ts.isSetAccessorDeclaration(node));
    const isReached = ts.isFunctionDeclaration(node) && node.name !== undefined && kept.has(node.name.text);
    if (isDeclarationWithBody) {
      if (!isReached) bodies.push([node.getStart(source), node.getEnd()]);
      return;
    }
    const hasFunctionBody = body && (ts.isFunctionExpression(node) || ts.isArrowFunction(node));
    if (hasFunctionBody) {
      bodies.push([body.getStart(source), body.getEnd()]);
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  let out = "";
  let from = 0;
  for (const [start, end] of bodies) {
    out += codeOnly.slice(from, start) + codeOnly.slice(start, end).replace(/[^\n]+/g, (run) => " ".repeat(run.length));
    from = end;
  }
  return out + codeOnly.slice(from);
}

/**
 * The patterns carry no `g` flag, so a match is a pure function of the text and is kept once per scope.
 * @param scope the scope the answer is kept in
 * @param scope.matches the answers so far, by pattern index
 * @param query the pattern to run
 * @param query.index the pattern's index in the list
 * @param query.pattern the pattern
 * @param query.text the text to match
 */
function matchOf({ matches }: { matches: Map<number, RegExpExecArray | null>; }, { index, pattern, text }: { index: number; pattern: RegExp; text: string; }) {
  if (!matches.has(index)) matches.set(index, pattern.exec(text));
  return matches.get(index);
}

/**
 * Every file the closure walk follows from `file`, with the names it reaches in each. The tool's own imports are included, since a project reaches the tool through them and `localImports` cannot see them. What an import binds depends on the file alone, so only that is kept; which names are reached depends on the caller.
 * @param file the file whose imports are followed
 * @param referenced the identifiers the file's reachable code uses, or null with no parser
 * @param memo the memo the imports are kept in
 */
function closureEdges(file: string, referenced: Set<string> | null, memo: ClosureMemo = createClosureMemo()): { target: string; names: Set<string>; }[] {
  let bound = memo.edges.get(file);
  if (bound === undefined) {
    bound = [
      ...localImports(file).map((target) => ({ target, names: new Set(importedNamesFor(file, target)) })),
      ...toolImports(file).map(({ target, names }) => ({ target, names: new Set(names) })),
    ];
    memo.edges.set(file, bound);
  }
  return bound.map(({ target, names }) => ({ target, names: keepReferenced([...names], referenced) }));
}

/**
 * The names of `bound` that reachable code actually uses. With no parser every bound name is kept, which over-charges.
 * @param bound the names an import binds
 * @param referenced the identifiers the reachable code uses, or null with no parser
 */
function keepReferenced(bound: string[], referenced: Set<string> | null): Set<string> {
  return new Set(referenced === null ? bound : bound.filter((name) => referenced.has(name)));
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

/**
 * The field names that start a section. They are shared by the header pattern and the stop pattern, so the two cannot disagree. A bare `Refutation:` line must end an open `Acceptance:` block, or its commands would be swallowed as more acceptance commands.
 */
const SECTION_FIELD_NAMES = [ACCEPTANCE_FIELD, "Refutation", "Mutation"];

/**
 * Is this line another section's bare header? It is one predicate, so the block end and the loop cannot disagree about what ends a block. `Hand-run output` has its own predicate, since its name has a space and the pattern built from the list would demand exactly one, and a bare `**Hand-run output:**` line ends an open `Acceptance:` block rather than being read as a command.
 * @param trimmed the line, trimmed
 */
export function isSectionHeaderLine(trimmed: string): boolean {
  return handRunOutputHeader(trimmed).matched
    || SECTION_FIELD_NAMES.some((name) => new RegExp(`^(?:\\*\\*|__)?${name}:(?:\\*\\*|__)?`, "i").test(trimmed));
}
