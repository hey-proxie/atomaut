/**
 * Which Acceptance commands need the fleet or the lab, and how a row's own answer to whether it does decides that, with the trimming that stops a bullet or a disclaimer from routing a row by accident.
 */
import { RESOURCES, FLEET_QUESTION, ACCEPTANCE_FIELD } from "../../project/project-vocabulary.ts";
import { extractLabeledSection } from "../../specs/region-paths.ts";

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
  return section === null ? null : disagreementUnderNo(section);
}

function disagreementUnderNo(section: string): { declared: "no"; routed: boolean; reason: string | null; } | null {
  const invocation = patternReason(section, INVOCATION_PATTERNS);
  if (invocation !== null) return { declared: "no", routed: true, reason: invocation };
  const silenced = NAMED_PATTERNS.find(([pattern]) => pattern.test(section));
  return silenced ? { declared: "no", routed: false, reason: silenced[1] } : null;
}

/**
 * The paragraph starting at the disclaimer label ends where a lazy Markdown block ends, so a numbered clause after it is still read. A row stating a real hardware dependency still routes; only the paragraph saying the work is out does not.
 * @param section the Acceptance span of a row body
 */
function withoutScopeDisclaimer(section: string): string {
  return withoutLazyBlocks(section, SCOPE_DISCLAIMER);
}

type LazyBlockState = { inFence: boolean; block: { open: boolean; afterBlank: boolean; }; };

/**
 * A fence, opening or closing, ends the block, so the line after a closing fence is not the bullet's continuation.
 * @param section the text to trim
 * @param marker the line that opens a block to remove
 */
function withoutLazyBlocks(section: string, marker: RegExp): string {
  let state: LazyBlockState = { inFence: false, block: { open: false, afterBlank: false } };
  return section.split(/\r\n|\r|\n/).filter((line) => {
    const step = lazyBlockStep(line, marker, state);
    state = step.state;
    return step.keep;
  }).join("\n");
}

function lazyBlockStep(line: string, marker: RegExp, state: LazyBlockState): { keep: boolean; state: LazyBlockState; } {
  if (/^\s*(```|~~~)/.test(line)) return { keep: true, state: { inFence: !state.inFence, block: { ...state.block, open: false } } };
  if (state.inFence) return { keep: true, state };
  return lazyProseStep(line, marker, state);
}

function lazyProseStep(line: string, marker: RegExp, state: LazyBlockState): { keep: boolean; state: LazyBlockState; } {
  if (marker.test(line)) return { keep: false, state: { inFence: state.inFence, block: { open: true, afterBlank: false } } };
  if (line.trim() === "") return { keep: true, state: { inFence: state.inFence, block: { ...state.block, afterBlank: state.block.open } } };
  if (state.block.open && !endsLazyBlock(line, state.block)) return { keep: false, state };
  return { keep: true, state: { inFence: state.inFence, block: { ...state.block, open: false } } };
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
