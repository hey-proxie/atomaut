// @ts-check
/**
 * module: what a reviewer's `needs a decision` verdict says, as far as the answerer may read it (HEY-52) -- PURE. The reviewer is told to quote the plan's decision, give `Reading 1 (hold the plan):` and
 * `Reading 2 (accept the departure):`, and say which it recommends (`plugins/atomic-reviewer/prompt/decisions.ts`). Only an unconditional recommendation of Reading 2 is for the answerer; anything else waits for a person.
 */
import type { VerdictRead } from "./verdict.types.ts";

/** A reading's label at the start of a line, with the list mark, quote mark or emphasis around it. The group is its number. */
const READING = /^[\s>*\-+]*Reading\s+([12])\b[^:\n]*:\**[ \t]*/i;

/** Where a reviewer says which reading it recommends. */
const RECOMMENDS = /\b(?:I\s+)?recommend\w*\s+(?:\*\*)?Reading\s+[12]/gi;

/** The words that make a recommendation conditional. */
const CONDITION = /\b(?:if|unless|otherwise)\b/i;

/** A word just before "recommend" that turns it round. */
const AGAINST = /(?:\bnot|n't|\bnever|\bcannot)(?:\s+\w+)?\s*$/i;

/** Where a sentence ends: its stop and the space after it, or a blank line. */
const SENTENCE_END = /[.!?]\**\s+|\n\s*\n/g;

/** A quoted span: curly quotes, straight quotes, or a line of a markdown quote. */
const QUOTED = [/“([^”]+)”/g, /"((?:\\.|[^"\\\n])+)"/g, /^\s*>\s*(.+)$/gm];

/**
 * The verdict read, or why it is not for the answerer: it needs both readings, and a recommendation of Reading 2 with no "if", "unless" or "otherwise". PURE.
 * @param body the whole verdict, as the reviewer posted it
 */
export function readVerdictForAnswer(body: string): VerdictRead {
  const lines = body.split("\n");
  const [first, second] = ["1", "2"].map((number) => lines.findIndex((line) => READING.exec(line)?.[1] === number));
  if (first === -1 || second === -1) return { parked: "the verdict does not give both readings" };
  const reading2 = readingText(lines, second);
  if (reading2 === "") return { parked: "Reading 2 says nothing" };
  const refusal = recommendationRefusal(body);
  return refusal === null ? { reading2, quoted: quotedSpans(lines.slice(0, first).join("\n")) } : { parked: refusal };
}

/** The text of the reading whose label is on line `at` of `lines`: up to a blank line, a heading, the other reading or the recommendation. PURE. */
function readingText(lines: readonly string[], at: number): string {
  const rest = [lines[at].replace(READING, ""), ...lines.slice(at + 1)];
  const end = rest.findIndex((line, index) => index > 0 && (line.trim() === "" || /^#{1,6}\s/.test(line) || READING.test(line)));
  const paragraph = (end === -1 ? rest : rest.slice(0, end)).join("\n");
  return paragraph.split(/\bI\s+recommend\b/i, 1)[0].replace(/\*+$/, "").trim();
}

/** Why the recommendation in the verdict `body` is not for the answerer, or null: there is one that is not negated, every one is of Reading 2, and none sets a condition from the start of its sentence to the end of its paragraph. PURE. */
function recommendationRefusal(body: string): string | null {
  const found = body.matchAll(RECOMMENDS).toArray();
  if (found.length === 0 || found.some(({ index }) => AGAINST.test(body.slice(0, index)))) return "the reviewer recommends no reading";
  if (found.some(([words]) => !words.endsWith("2"))) return "the reviewer recommends Reading 1";
  const isConditional = found.some(({ index }) => CONDITION.test(body.slice(sentenceStart(body, index)).split(/\n\s*\n/, 1)[0]));
  return isConditional ? "the reviewer's recommendation has a condition" : null;
}

/** Where the sentence of `body` that holds position `at` starts. PURE. */
function sentenceStart(body: string, at: number): number {
  const last = body.slice(0, at).matchAll(SENTENCE_END).toArray().at(-1);
  return last === undefined ? 0 : last.index + last[0].length;
}

function quotedSpans(text: string): readonly string[] {
  return QUOTED.flatMap((pattern) => text.matchAll(pattern).map(([, span]) => span.replaceAll(String.raw`\"`, '"').trim()).toArray());
}
