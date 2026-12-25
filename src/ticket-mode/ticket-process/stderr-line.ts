// @ts-check
/** The last line a ticket process's command wrote to stderr, which an exit of 0 is recorded with (HEY-387): a wrapper that hides a failure has often said it there. */
import { StringDecoder } from "node:string_decoder";

/** How much of one line is kept: its start. A word this cuts is left out, so that no half of a token, which would not be redacted, is kept. */
const KEPT_CHARS = 4_096;

/** Takes the chunks of a command's stderr, which may split a line or a character, and says the last line that says something, or an empty string. */
export class LastLine {
  readonly #decoder = new StringDecoder("utf8");
  #ended = "";
  #open = "";

  take(chunk: Buffer): void {
    const [first = "", ...rest] = this.#decoder.write(chunk).split(/[\r\n]/);
    this.#open = (this.#open + first).slice(0, KEPT_CHARS);
    for (const next of rest) this.#begin(next);
  }

  get line(): string {
    if (this.#open.trim() === "") return this.#ended;
    return this.#open.length < KEPT_CHARS ? this.#open : this.#open.replace(/(?<=\s)\S*$/, "");
  }

  /** The open line has ended, and `next` follows it. */
  #begin(next: string): void {
    this.#ended = this.line;
    this.#open = next.slice(0, KEPT_CHARS);
  }
}
