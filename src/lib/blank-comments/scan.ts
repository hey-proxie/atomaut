/** What one scan of a file's text has found so far. */
import type { Comment } from "../blank-comments.types.ts";
import { endOfLine } from "./token-patterns.ts";

/**
 * The state one scan of a file's text accumulates: the comments it found, the `(` still open in the code read,
 * the `<` found to start no JSX element, and the index a search for a block comment's closer stopped at, so a
 * later `/*` does not search to the end of the text again.
 */
export class Scan {
  readonly text: string;
  #comments: Comment[] = [];
  #parentheses: boolean[] = [];
  #notElements = new Set<number>();
  #noCloserFrom = Infinity;

  /** One scan of the file's `text`, with nothing found in it yet. */
  constructor(text: string) {
    this.text = text;
  }

  /**
   * The index after the comment that starts at `at` in the text, or `at` itself where none does. A `/*` with no
   * closer starts none: in a file that compiles it is the inside of something read wrongly (a regex taken for a
   * division, JSX text), and blanking from it would hide the rest of the file. That none follows is remembered,
   * so the next `/*` does not search to the end of the text again.
   */
  endOfComment(at: number): number {
    const { text } = this;
    if (text[at + 1] === "/") return endOfLine(text, at);
    if (text[at + 1] !== "*" || at + 2 >= this.#noCloserFrom) return at;
    const closer = text.indexOf("*/", at + 2);
    if (closer === -1) this.#noCloserFrom = at + 2;
    return closer === -1 ? at : closer + 2;
  }

  /** Adds `comment` to those the scan found, and returns the index after it. */
  record(comment: Comment): number {
    this.#comments.push(comment);
    return comment[1];
  }

  /** Drops the comments recorded at or after `mark`, as a failed element drops what it read. */
  dropCommentsTo(mark: number): void {
    this.#comments.length = mark;
  }

  /** Hands out the parentheses open in the code read so far, and starts a fresh set for the element read behind them. */
  takeParentheses(): boolean[] {
    const saved = this.#parentheses;
    this.#parentheses = [];
    return saved;
  }

  /** Puts back the `saved` parentheses an element set aside, as the element ends or fails. */
  restoreParentheses(saved: boolean[]): void {
    this.#parentheses = saved;
  }

  /** The comments found, in the order the scan found them. */
  get comments(): Comment[] { return this.#comments; }

  /** The `(` still open in the code read, each one `true` where it opened the head of a control statement. */
  get openParentheses(): boolean[] { return this.#parentheses; }

  /** The `<` found to start no JSX element. */
  get notElements(): Set<number> { return this.#notElements; }
}
