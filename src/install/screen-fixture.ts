// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a test fixture: it only keeps the text a fake terminal was drawn; nothing is written to a real one
/** The escape character that starts a terminal control sequence. */
const ESCAPE_CHARACTER = "\u{1B}";
/** What a terminal shows after it has drawn `chunks`: the lines, with the cursor moves the library makes (up, down, to the left edge, erase a line, erase below) applied. */
export class Screen {
  private rows: string[] = [""];
  private row = 0;
  feed(chunk: string): void {
    for (const part of chunk.split(/(\u{1B}\[[0-9;?]*[A-Za-z]|\n)/u)) this.apply(part);
  }
  private apply(part: string): void {
    const move = /^\u{1B}\[(\d*)([ABJKGD])$/u.exec(part);
    if (part === "\n") this.goto(this.row + 1);
    else if (move?.[2] === "A") this.row = Math.max(0, this.row - Number(move[1] || 1));
    else if (move?.[2] === "B") this.goto(this.row + Number(move[1] || 1));
    else if (part === `${ESCAPE_CHARACTER}[2K`) this.rows[this.row] = "";
    else if (part === `${ESCAPE_CHARACTER}[J`) this.rows.length = this.row + 1, this.rows[this.row] = "";
    else if (!part.startsWith(ESCAPE_CHARACTER)) this.rows[this.row] += part;
  }
  private goto(row: number): void {
    while (this.rows.length <= row) this.rows.push("");
    this.row = row;
  }
  lines(): string[] {
    return this.rows.map((line) => line.trimEnd());
  }
}
