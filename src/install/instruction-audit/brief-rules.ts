/**
 * The rules of the generated briefs. The repository's register names a module that renders them, and each paragraph is linked to the source file that writes it, found by its words:
 * a template puts values between them, so a file is judged by how many runs of a few words it holds.
 */
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { BriefDeclaration } from "./audit.types.ts";
import type { Linking, RenderedBrief, Renderer, SourceText, Written } from "./brief-rules.types.ts";
import { blocksOf, sentencesOf } from "./find-rules.ts";
import type { Block } from "./find-rules.types.ts";

/** The run of words sought first, and the shorter one for a sentence that values cut into smaller pieces. */
const WINDOWS = [6, 3];
const NOT_WRITTEN_HERE = /(?:\.test|\.types|\.d)\.ts$|fixture/v;
/** A line of a comment. A template's line that starts with `**` or `*word*` is text of the brief, not one. */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*(?:\s|\/|$))/v;
/** What a string literal writes for a character, and a brief shows as the character itself. */
const ESCAPE = /\\([`"'$\\])/gv;
const NEWLINE_ESCAPE = /\\n/gv;

/**
 * The paragraphs of the rendered briefs, by the file that writes each, each at its line there. One no file holds is the renderer's.
 * @param root the repository's root
 * @param declaration the module that renders the briefs, and the folder they are written in
 * @param declaration.renderer the module's path, which exports `renderedBriefs`
 * @param declaration.writtenIn the folder of the source files
 */
export async function briefBlocks(root: string, { renderer, writtenIn }: BriefDeclaration): Promise<Map<string, Block[]>> {
  const { renderedBriefs } = await import(pathToFileURL(join(root, renderer)).href) as Renderer;
  const sources = sourceTexts(root, writtenIn);
  const paragraphs = renderedBriefs().flatMap((brief) => paragraphsOf(brief, sources, renderer));
  return bySourceOf(paragraphs);
}

/**
 * The paragraphs of each source, each text once: the briefs share many.
 * @param paragraphs every brief's paragraphs, each with its source
 */
function bySourceOf(paragraphs: readonly (Block & Written)[]): Map<string, Block[]> {
  const grouped = Map.groupBy(paragraphs, ({ source }) => source);
  return new Map(grouped.entries().map(([source, written]) => [source, onceEach(written)]));
}

const onceEach = (paragraphs: readonly Block[]): Block[] => new Map(paragraphs.map(({ line, text }) => [text, { line, text }])).values().toArray();

/**
 * Each paragraph of a brief, cut where the file that writes its sentences changes.
 * @param brief the brief, of which the `text` is read
 * @param sources the files that may write it
 * @param renderer the file a sentence no source holds is given to
 */
function paragraphsOf(brief: RenderedBrief, sources: readonly SourceText[], renderer: string): (Block & Written)[] {
  const blocks = blocksOf(brief.text);
  const given = { renderer, tally: tallyOf(blocks, sources) };
  return blocks.flatMap((block) => runsOf(block, sources, given));
}

function runsOf(block: Block, sources: readonly SourceText[], given: Linking): (Block & Written)[] {
  const runs: (Block & Written)[] = [];
  for (const sentence of sentencesOf(block.text)) addTo(runs, sentence, chosenOf(candidatesOf(sources, sentence), given));
  return runs;
}

function addTo(runs: (Block & Written)[], sentence: string, written: Written): void {
  const last = runs.at(-1);
  if (last?.source === written.source && last.line === written.line) last.text += ` ${sentence}`;
  else runs.push({ ...written, text: sentence });
}

const flat = (text: string): string => text.replaceAll(/\s+/gv, " ").trim();

function sourceTexts(root: string, writtenIn: string): SourceText[] {
  const paths = globSync(`${writtenIn}/**/*.ts`, { cwd: root }).filter((path) => !NOT_WRITTEN_HERE.test(path));
  if (paths.length === 0) throw new Error(`the register's briefs are written in ${writtenIn}, which holds no source file`);
  return paths.toSorted((a, b) => a.localeCompare(b)).map((path) => sourceText(path, readFileSync(join(root, path), "utf8")));
}

function sourceText(path: string, code: string): SourceText {
  const lines = code.split("\n").map((line) => (COMMENT_LINE.test(line) ? "" : flat(line.replaceAll(NEWLINE_ESCAPE, " ").replaceAll(ESCAPE, "$1"))));
  const starts: number[] = [];
  let length = 0;
  for (const line of lines) {
    starts.push(length);
    if (line !== "") length += line.length + 1;
  }
  return { path, flat: lines.filter(Boolean).join(" "), starts };
}

/**
 * How many sentences of a brief each file alone holds best: what says which files write that brief.
 * @param blocks the brief's paragraphs
 * @param sources the files that may write it
 */
function tallyOf(blocks: readonly Block[], sources: readonly SourceText[]): ReadonlyMap<string, number> {
  const alone = blocks.flatMap(({ text }) => sentencesOf(text)).map((sentence) => candidatesOf(sources, sentence)).filter((held) => held.length === 1);
  return new Map(Map.groupBy(alone, ([{ source }]) => source).entries().map(([source, held]) => [source, held.length]));
}

/**
 * Of the files that hold a sentence's words alike, the one that writes most of the rest of its brief, then the first by name; the renderer when none does.
 * @param candidates where each of those files holds them
 * @param given the renderer, and each file's count of the brief's sentences
 * @param given.renderer the file of a sentence no source holds
 * @param given.tally each file's count
 */
function chosenOf(candidates: readonly Written[], { renderer, tally }: Linking): Written {
  const count = ({ source }: Written): number => tally.get(source) ?? 0;
  return candidates.toSorted((a, b) => count(b) - count(a)).at(0) ?? { source: renderer, line: 0 };
}

/**
 * Where each file that holds the most runs of the words of `sentence` first holds one; none when no file holds any.
 * @param sources the files that may hold them
 * @param sentence the sentence of a brief
 */
function candidatesOf(sources: readonly SourceText[], sentence: string): Written[] {
  for (const size of WINDOWS) {
    const held = heldBy(sources, windowsOf(sentence, size));
    if (held.length > 0) return held;
  }
  return [];
}

function windowsOf(sentence: string, size: number): string[] {
  const words = flat(sentence).split(" ");
  return Array.from({ length: Math.max(1, words.length - size + 1) }, (_, at) => words.slice(at, at + size).join(" "));
}

function heldBy(sources: readonly SourceText[], windows: readonly string[]): Written[] {
  const counted = sources.map((source) => ({ source, held: windows.filter((window) => source.flat.includes(window)) }));
  const most = Math.max(0, ...counted.map(({ held }) => held.length));
  if (most === 0) return [];
  return counted.filter(({ held }) => held.length === most).map(({ source, held }) => ({ source: source.path, line: lineAt(source, source.flat.indexOf(held[0])) }));
}

/**
 * The line of a source that holds the character `at` of its flat text: the last line with text that starts at or before it.
 * @param source the source, of which the `starts` of its lines are read
 * @param at the character's place
 */
const lineAt = (source: SourceText, at: number): number => source.starts.findLastIndex((start) => start <= at) + 1;
