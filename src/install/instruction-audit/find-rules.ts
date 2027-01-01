/** The rules of a Markdown instruction text: the sentences of its list items and paragraphs that give an order. Explanations are left alone. */
import type { Rule } from "./audit.types.ts";
import type { Block } from "./find-rules.types.ts";

const ORDER_WORDS = /\b(?:must|never|always|only|do not|don't)\b/iv;
const IMPERATIVE_VERBS = new Set(("add ask avoid build call carry check commit declare delete describe do document fix follow give hand keep leave list make merge move name open pass point prefer print push put " +
  "read remove replace report return run say set skip split start stop test update use wait write").split(" "));
const BLOCK_START = /^\s*(?:[*+\-]|\d+\.)\s+/v;
/** A heading, a table row, a quote's mark or a blank line ends the block before it and starts none. */
const NOT_PROSE = /^\s*(?:$|#|\||<!--)/v;
const FENCE = /^\s*(?:```|~~~)/v;
const SENTENCE_END = /(?<=[.!?])\s+(?=[*`"\(\[]*[A-Z])/v;
/** A list item's bold lead-in, such as `**Lint:**`, which is its title and not its first words. */
const LEAD_IN = /^\*\*[^*]+[.:]\*\*\s*/v;
const CODE_SPAN = /`[^`]*`/gv;
/** A skill's name and description ahead of its text, which say when to load it. */
const FRONT_MATTER = /^---\n[\s\S]*?\n---(?=\n|$)/v;

/**
 * A skill's text with its front matter blank, each line still at its number.
 * @param markdown the skill's text
 */
export const withoutFrontMatter = (markdown: string): string => markdown.replace(FRONT_MATTER, (matter) => matter.replaceAll(/[^\n]/gv, ""));

/**
 * Every rule of the instruction file `source`, in the order written.
 * @param source the file's path from the repository's root
 * @param markdown the file's text
 */
export const findRules = (source: string, markdown: string): Rule[] => rulesIn(source, blocksOf(markdown));

/**
 * The rules of the paragraphs and list items `blocks` of `source`.
 * @param source the file's path from the repository's root
 * @param blocks its paragraphs and list items
 */
export const rulesIn = (source: string, blocks: readonly Block[]): Rule[] =>
  blocks.flatMap(({ line, text }) => sentencesOf(text).filter(isOrder).map((sentence) => ({ source, line, text: sentence })));

/**
 * The sentences of a block's text.
 * @param text the block's text
 */
export const sentencesOf = (text: string): string[] => text.split(SENTENCE_END);

/**
 * Whether `sentence` gives an order: it holds a word of obligation outside code, or starts with an imperative verb.
 * @param sentence one sentence of a block
 */
function isOrder(sentence: string): boolean {
  const words = sentence.replace(LEAD_IN, "");
  const firstWord = /^[a-z]+/iv.exec(words)?.[0].toLowerCase();
  return ORDER_WORDS.test(words.replaceAll(CODE_SPAN, "")) || (firstWord !== undefined && IMPERATIVE_VERBS.has(firstWord));
}

/**
 * The paragraphs and list items of `markdown`, each with its first line's number. Fenced code is skipped.
 * @param markdown the file's text
 */
export function blocksOf(markdown: string): Block[] {
  const collector = new BlockCollector();
  for (const [index, line] of markdown.split("\n").entries()) collector.read(line, index + 1);
  return collector.blocks;
}

/** Gathers lines into blocks: a list item's first line, and a line after nothing, start one, and every other line goes on with it. */
class BlockCollector {
  readonly blocks: Block[] = [];
  private open: Block | null = null;
  private isFenced = false;

  read(line: string, number: number): void {
    const isFence = FENCE.test(line);
    if (isFence) this.isFenced = !this.isFenced;
    if (isFence || this.isFenced || NOT_PROSE.test(line)) this.open = null;
    else this.add(line, number);
  }

  private add(line: string, number: number): void {
    if (this.open === null || BLOCK_START.test(line)) this.start(line, number);
    else this.open.text += ` ${line.trim()}`;
  }

  private start(line: string, number: number): void {
    this.open = { line: number, text: line.replace(BLOCK_START, "").trim() };
    this.blocks.push(this.open);
  }
}
