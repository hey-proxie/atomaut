/**
 * Reads the `Hand-fix:` and `Not-a-hand-fix:` lines of a pull request body into the declarations they make, and keeps apart the lines that name
 * one and miss its shape. The ledger counts them and the `pr-open` refusal quotes them, so the format is stated once.
 */
/** What a human-side change can be WITHOUT being a hand fix, each ruled out by the row ("not in this row"). */
export const NOT_A_HAND_FIX = Object.freeze(["decision", "credential", "publish"]);

const HAND_FIX_LINE = /^\s*(?:[-*>]\s+)?(?:\*\*|__)?Hand-fix:(?:\*\*|__)?\s*(.*)$/i;
const NOT_A_HAND_FIX_LINE = /^\s*(?:[-*>]\s+)?(?:\*\*|__)?Not-a-hand-fix:(?:\*\*|__)?\s*(.*)$/i;
/** `<what the org should have done> — <which gate or brief would have done it>`: an EM DASH, and both halves. */
const HAND_FIX_SHAPE = /^(\S.*?)\s+—\s+(\S.*)$/;
/** `<decision|credential|publish> — <reason>`. */
const NOT_A_HAND_FIX_SHAPE = new RegExp(`^(${NOT_A_HAND_FIX.join("|")})\\s+—\\s+(\\S.*)$`);

/** The one-line spelling both refusals print, so an author learns the format from the first refusal. */
export const HAND_FIX_FORMAT = "Hand-fix: <what the org should have done> — <which gate or brief would have done it>";
export const NOT_A_HAND_FIX_FORMAT = `Not-a-hand-fix: <${NOT_A_HAND_FIX.join("|")}> — <reason>`;

/**
 * The refusal `pr-open.ts` prints for a malformed declaration, or null when the body has none.
 * @param body the pull request's body
 */
export function declarationRefusal(body: string): string | null {
  const { malformed } = declarationsIn(body);
  if (malformed.length === 0) return null;
  return `pr-open: REFUSED -- ${malformed.length} hand-fix declaration(s) miss the format (an em dash and both halves `
    + `are required; a hyphen does not clear it), so the ledger would silently not count them:\n`
    + malformed.map((line) => `  IGNORED: ${line}`).join("\n")
    + `\nThe formats:\n  ${HAND_FIX_FORMAT}\n  ${NOT_A_HAND_FIX_FORMAT}\nNothing was sent to GitHub (#2939).`;
}

/**
 * Every `Hand-fix:` and `Not-a-hand-fix:` line in a body. `malformed` keeps the lines that NAME a declaration and miss its shape (a hyphen, one half missing), so a refusal can quote them and a count never silently drops one.
 * @param body the pull request's body, or null when it has none
 */
export function declarationsIn(body: string | null | undefined): {
    handFixes: { did: string; gate: string; }[]; notHandFixes: { kind: string; reason: string; }[];
    malformed: string[];
} {
  const handFixes: { did: string; gate: string; }[] = [];
  const notHandFixes: { kind: string; reason: string; }[] = [];
  const malformed: string[] = [];
  for (const line of String(body ?? "").split(/\r\n|\r|\n/)) readDeclarationLine({ line, handFixes, notHandFixes, malformed });
  return { handFixes, notHandFixes, malformed };
}

function readDeclarationLine({ line, handFixes, notHandFixes, malformed }: {
    line: string; handFixes: { did: string; gate: string; }[]; notHandFixes: { kind: string; reason: string; }[]; malformed: string[];
}): void {
  const hand = HAND_FIX_LINE.exec(line);
  const not = NOT_A_HAND_FIX_LINE.exec(line);
  const shape = hand ? HAND_FIX_SHAPE.exec(hand[1].trim()) : not ? NOT_A_HAND_FIX_SHAPE.exec(not[1].trim()) : null;
  if (!hand && !not) return;
  if (!shape) malformed.push(line.trim());
  else if (hand) handFixes.push({ did: shape[1].trim(), gate: shape[2].trim() });
  else notHandFixes.push({ kind: shape[1], reason: shape[2].trim() });
}
