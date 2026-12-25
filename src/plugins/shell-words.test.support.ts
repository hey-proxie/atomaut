/**
 * Test support: the words a shell makes of a printed command, without starting one. It reads what `singleQuoted` and `installCommandOf` write (bare words, single quotes
 * and a backslash outside them) and refuses anything a shell would expand. `shell-words.e2e.test.ts` runs one list of commands against this and bash.
 */
const PIECE = /'([^']*)'|\\(.)|([A-Za-z0-9_@%+=:,./~-]+)|( +)/y;

/**
 * The words of `command`.
 * @param command the printed command
 */
export function shellWords(command: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  for (const [, quoted, escaped, bare, space] of pieces(command)) {
    if (space === undefined) word = (word ?? "") + (quoted ?? escaped ?? bare);
    else word = ended(words, word);
  }
  ended(words, word);
  return words;
}

function ended(words: string[], word: string | null): null {
  if (word !== null) words.push(word);
  return null;
}

function* pieces(command: string): Generator<RegExpExecArray> {
  PIECE.lastIndex = 0;
  while (PIECE.lastIndex < command.length) yield pieceAt(command, PIECE.lastIndex);
}

/** The piece of `command` that starts `at`. */
function pieceAt(command: string, at: number): RegExpExecArray {
  const piece = PIECE.exec(command);
  if (piece === null) throw new Error(`a shell would not take this as written, at ${at}: ${command}`);
  return piece;
}
