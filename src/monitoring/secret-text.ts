/**
 * The one list of secret patterns (`secret-patterns.json`), in the forms `src/` needs beside Vector's own: whether a line holds a secret, a text without its secret lines, and a text with each secret replaced. A
 * private key block is one thing in all of them, from its BEGIN line to its END line, or to the end of the text when it has no END. PURE.
 * @module
 */
import { secretPatterns } from "./journal.ts";
import type { SecretFree, SecretSpan, SecretWords } from "./secret-text.types.ts";

const PATTERNS = secretPatterns().map(({ name, regex, ignoreCase }) => ({ name, regex: new RegExp(regex, ignoreCase ? "im" : "m") }));

/** The pattern whose group `edge` says where a private key block starts and ends. */
const BLOCK = "private-key";
const EDGES = new RegExp(PATTERNS.find(({ name }) => name === BLOCK)?.regex.source ?? "", "g");

/** Whether `line`, judged alone, holds a secret. */
export const holdsSecret = (line: string): boolean => PATTERNS.some(({ regex }) => regex.test(line));

/** For each of `lines`, whether it holds a secret or is part of a private key block. */
export function secretLines(lines: readonly string[]): boolean[] {
  let isInKey = false;
  return lines.map((line) => {
    const isHidden = isInKey || holdsSecret(line);
    const edge = line.matchAll(EDGES).toArray().at(-1)?.groups?.edge;
    if (edge !== undefined) isInKey = edge === "BEGIN";
    return isHidden;
  });
}

/** `text` without its secret lines, and how many were left out. */
export function withoutSecretLines(text: string): SecretFree {
  const lines = text.split("\n");
  const hidden = secretLines(lines);
  const kept = lines.filter((_line, index) => !hidden[index]);
  return { text: kept.join("\n"), left: lines.length - kept.length };
}

/**
 * `text` with each secret replaced by what `words` says of it. All are found in `text` as it came, so no pattern reads another's replacement, and those that overlap are one.
 * @param text the text to read
 * @param words what stands for one secret, its name included
 */
export function withSecretsReplaced(text: string, words: SecretWords): string {
  let replaced = "";
  let done = 0;
  for (const span of joined(spansOf(text))) {
    replaced += `${text.slice(done, span.start)}${words(span)}`;
    done = span.end;
  }
  return `${replaced}${text.slice(done)}`;
}

/** Where the first secret of `text` is, its name left out, or null. */
export function firstSecretStart(text: string): number | null {
  const starts = spansOf(text).map((span) => span.start + span.kept.length);
  return starts.length === 0 ? null : Math.min(...starts);
}

/** Every secret of `text`: each match of each pattern, and each private key block. */
function spansOf(text: string): SecretSpan[] {
  const shapes = PATTERNS.filter(({ name }) => name !== BLOCK).flatMap(({ name, regex }) => text.matchAll(new RegExp(regex.source, `${regex.flags}g`)).toArray().map((match) => spanOf(name, match)));
  return [...blocksOf(text), ...shapes];
}

/** The span of one `match` of the pattern `pattern`, without the blank space around it, and without the group `tail` that ends it. */
function spanOf(pattern: string, match: RegExpExecArray): SecretSpan {
  const [whole] = match;
  const start = match.index + whole.length - whole.trimStart().length;
  const end = match.index + whole.trimEnd().length - (match.groups?.tail ?? "").length;
  return { pattern, start, end, kept: match.groups?.name ?? "" };
}

/** The private key blocks of `text`: from a BEGIN marker to its END marker or the end of the text, and an END marker that no BEGIN opened by itself. */
function blocksOf(text: string): SecretSpan[] {
  const blocks: SecretSpan[] = [];
  const block = (start: number, end: number) => blocks.push({ pattern: BLOCK, start, end, kept: "" });
  let opened: number | null = null;
  for (const marker of text.matchAll(EDGES)) {
    if (marker.groups?.edge === "BEGIN") opened ??= marker.index;
    else {
      block(opened ?? marker.index, marker.index + marker[0].length);
      opened = null;
    }
  }
  if (opened !== null) block(opened, text.length);
  return blocks;
}

/** `spans` in the order of the text, each run of overlapping ones as one, under the name of the one that starts first. A later one hides from where the first's kept name ends. */
function joined(spans: readonly SecretSpan[]): SecretSpan[] {
  const merged: SecretSpan[] = [];
  for (const span of spans.toSorted((one, two) => one.start - two.start)) {
    const last = merged.at(-1);
    if (last === undefined || span.start >= last.end) merged.push(span);
    else if (span.end > last.end) merged[merged.length - 1] = { ...last, end: span.end };
  }
  return merged;
}
