/**
 * A transcript's lines, read as records: each line's JSON, where it starts, when it was stamped. A LEAF: it imports only `node:` modules, so the Codex reader of ticket mode (`codex-turns.ts`)
 * reads a session file without the trace store's row-mode imports (ADR 0019 step 3). `src/trace/store.ts` re-exports all three names for its own readers.
 */
export type Rec = { start: number; index: number; at: number; record: any };

/**
 * @param text one transcript, or the part of one that starts at a line boundary
 * @returns `start` is a byte offset into `text`; `unreadable` the start of each line that is not JSON;
 *   `tail` where a final line WITHOUT its newline begins when it is not JSON (a half-written line, to be read again), else `null`; `end` where the readable text ends
 */
export function readRecords(text: string): { records: Rec[]; unreadable: number[]; end: number; tail: number | null; } {
  const records: Rec[] = [];
  const unreadable: number[] = [];
  let start = 0;
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (line.trim()) takeLine(line, { start, index }, { records, unreadable });
    start += Buffer.byteLength(line) + 1;
  }
  const tail = unfinishedTail(lines, text, unreadable);
  return { records, unreadable, end: tail ?? Buffer.byteLength(text), tail };
}

function unfinishedTail(lines: string[], text: string, unreadable: number[]): number | null {
  const lastLineStart = Buffer.byteLength(text) - Buffer.byteLength(lines[lines.length - 1]);
  return unreadable.at(-1) === lastLineStart ? lastLineStart : null;
}

/** Puts `line`, found at `position`, into `into`: as a record, or as unreadable (a live transcript's last line is often half written: counted and reported, never silently dropped). */
function takeLine(line: string, position: { start: number; index: number; }, into: { records: Rec[]; unreadable: number[]; }) {
  try {
    const record = JSON.parse(line);
    into.records.push({ ...position, at: Date.parse(record?.timestamp), record });
  } catch {
    into.unreadable.push(position.start);
  }
}
