/**
 * The one list of secret patterns (`secret-patterns.json`), in the forms `src/` needs beside Vector's own: whether a line holds a secret, a text without its secret lines, and a text with each secret replaced. A
 * private key block is one thing in all of them, from its BEGIN line to its END line, or to the end of the text when it has no END. PURE.
 * @module
 */
import { isSecretMatch, secretPatterns } from "./journal.ts";
import type { Compiled, Held, SecretFree, SecretSpan, SecretWords } from "./secret-text.types.ts";

/** The pattern whose group `edge` says where a private key block starts and ends. */
const BLOCK = "private-key";

const held: Held = {};

/** Whether `line`, judged alone, holds a secret. */
export const hasSecret = (line: string): boolean => list().patterns.some(({ regex }) => isSecretMatch(regex, line));

/** The list, read on the first call and not at import: a module that only may hide a secret, such as the ledger, must load where no file of the list is read. */
function list(): Compiled {
  held.list ??= compile();
  return held.list;
}

/** The shapes of the list, and the markers of a key block. THROWS for a list with no `private-key`. */
function compile(): Compiled {
  const patterns = secretPatterns().map(({ name, regex, ignoreCase }) => ({ name, regex: new RegExp(regex, ignoreCase ? "im" : "m") }));
  const block = patterns.find(({ name }) => name === BLOCK);
  if (block === undefined) throw new Error(`the list of secret patterns has no ${BLOCK}`);
  return { patterns, shapes: patterns.filter((pattern) => pattern !== block), edges: new RegExp(block.regex.source, "g") };
}

/** `text` without its secret lines, and how many were left out. */
export function withoutSecretLines(text: string): SecretFree {
  const lines = text.split("\n");
  const hidden = secretLines(lines);
  const kept = lines.filter((_line, index) => hidden[index] === false);
  return { text: kept.join("\n"), left: lines.length - kept.length };
}

/** For each of `lines`, whether it holds a secret or is part of a private key block. No pattern matches an empty line, and none is run on one: a text of nothing but line ends would run every pattern on each. */
export function secretLines(lines: readonly string[]): boolean[] {
  let isInKey = false;
  return lines.map((line) => {
    if (line === "") return isInKey;
    const isHidden = isInKey || hasSecret(line);
    const edge = line.matchAll(list().edges).toArray().at(-1)?.groups?.edge;
    if (edge !== undefined) isInKey = edge === "BEGIN";
    return isHidden;
  });
}

/**
 * `text` with each secret replaced by what `words` says of it. All are found in `text` as it came, so no pattern reads another's replacement, and those that overlap are one.
 * @param text the text to read
 * @param words what stands for one secret's span, its name and all
 */
export function withSecretsReplaced(text: string, words: SecretWords): string {
  let replaced = "";
  let done = 0;
  const spans = joined(spansOf(text));
  for (const span of spans) {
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
  const shapes = list().shapes.flatMap(({ name, regex }) => matchesOf(name, regex, text));
  return [...blocksOf(text), ...shapes];
}

/** The span of each match of `regex`, the pattern `pattern`, in `text`. A text it cannot be run on is one secret from end to end, as {@link isSecretMatch} has it. */
function matchesOf(pattern: string, regex: RegExp, text: string): SecretSpan[] {
  try {
    return text.matchAll(new RegExp(regex.source, `${regex.flags}g`)).map((match) => spanOf(pattern, match)).toArray();
  } catch {
    return [{ pattern, start: 0, end: text.length, kept: "" }];
  }
}

/** The span of one `match` of the pattern `pattern`, without the blank space around it, and without the group `tail` that ends it. */
function spanOf(pattern: string, match: RegExpExecArray): SecretSpan {
  const [whole] = match;
  const blank = whole.length - whole.trimStart().length;
  const end = match.index + whole.trimEnd().length - (match.groups?.tail ?? "").length;
  return { pattern, start: match.index + blank, end, kept: (match.groups?.name ?? "").slice(blank) };
}

/** The private key blocks of `text`: from a BEGIN marker to its END marker or the end of the text, and an END marker that no BEGIN opened by itself. */
function blocksOf(text: string): SecretSpan[] {
  const blocks: SecretSpan[] = [], markers = text.matchAll(list().edges);
  let opened: number | null = null;
  for (const marker of markers) {
    if (marker.groups?.edge === "BEGIN") opened ??= marker.index;
    else {
      blocks.push(blockSpan(opened ?? marker.index, marker.index + marker[0].length));
      opened = null;
    }
  }
  return opened === null ? blocks : [...blocks, blockSpan(opened, text.length)];
}

/** A key block from `start` to `end`, of which nothing is said again. */
const blockSpan = (start: number, end: number): SecretSpan => ({ pattern: BLOCK, start, end, kept: "" });

/** `spans` in the order of the text, each run of overlapping ones as one, under the name of the one that starts first. A later one hides from where the first's kept name ends. */
function joined(spans: readonly SecretSpan[]): SecretSpan[] {
  const merged: SecretSpan[] = [];
  const inOrder = spans.toSorted((one, two) => one.start - two.start);
  for (const span of inOrder) {
    const last = merged.at(-1);
    if (last === undefined || span.start >= last.end) merged.push(span);
    else if (span.end > last.end) merged[merged.length - 1] = { ...last, end: span.end };
  }
  return merged;
}
