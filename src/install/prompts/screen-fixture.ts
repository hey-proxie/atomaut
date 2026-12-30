import { ESCAPE_CHARACTER } from "../../lib/text/strip-ansi.ts";

/** What follows the escape character in the sequences the library draws with: a number, and the letter that says what to do. */
const SEQUENCE_TAIL = /^\[([0-9;?]*)([A-Za-z])/u;
/** What a terminal shows after it has drawn `chunks`: the lines, with the cursor moves the library makes (up, down, to the left edge, erase a line, erase below) applied. */
export class Screen {
  private rows: string[] = [""];
  private row = 0;
  feed(chunk: string): void {
    const [text, ...pieces] = chunk.split(ESCAPE_CHARACTER);
    this.write(text);
    for (const piece of pieces) this.apply(piece);
  }
  private apply(piece: string): void {
    const [sequence, count, letter] = SEQUENCE_TAIL.exec(piece) ?? [""];
    this.move(letter, count);
    this.write(piece.slice(sequence.length));
  }
  private write(text: string): void {
    for (const [index, line] of text.split("\n").entries()) {
      if (index > 0) this.goto(this.row + 1);
      this.rows[this.row] += line;
    }
  }
  private move(letter: string | undefined, count: string | undefined): void {
    const lines = Number(count || 1);
    if (letter === "A") this.row = Math.max(0, this.row - lines);
    else if (letter === "B") this.goto(this.row + lines);
    else if (letter === "K" && count === "2") this.rows[this.row] = "";
    else if (letter === "J" && count === "") this.eraseBelow();
  }
  private eraseBelow(): void {
    this.rows.length = this.row + 1;
    this.rows[this.row] = "";
  }
  private goto(row: number): void {
    while (this.rows.length <= row) this.rows.push("");
    this.row = row;
  }
  lines(): string[] {
    return this.rows.map((line) => line.trimEnd());
  }
}
