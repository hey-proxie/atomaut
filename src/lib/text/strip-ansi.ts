/** The character that starts a terminal escape sequence. */
export const ESCAPE_CHARACTER = "\u{1B}";
/** What follows the escape character: a CSI sequence (colour, cursor), or one character. `]` is among those, so an OSC sequence (a title, a link) with no end loses only its start. */
const TAIL = /^(?:\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/u;
/** Ends an OSC sequence, as `ESC \` does. */
const BELL = "\u{7}";

/**
 * `text` without its ANSI escapes, every one a terminal read can carry. PURE.
 * @param text the terminal text
 */
export function stripAnsi(text: string): string {
  const [first, ...rest] = text.split(ESCAPE_CHARACTER);
  return first + rest.map((piece, index) => afterEscape(piece, rest[index + 1])).join("");
}

/**
 * `piece` without the sequence its escape character starts; with that character, when it starts none.
 * @param piece the text from one escape character to the next
 * @param next the text after the next one, absent at the end
 */
function afterEscape(piece: string, next: string | undefined): string {
  const bell = piece.indexOf(BELL);
  if (bell !== -1 && piece.startsWith("]")) return piece.slice(bell + 1);
  if (piece.startsWith("]") && next?.startsWith("\\")) return "";
  return TAIL.test(piece) ? piece.replace(TAIL, "") : ESCAPE_CHARACTER + piece;
}
