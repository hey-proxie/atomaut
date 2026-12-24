/**
 * The `blankComments` chain of hey-proxie/toolchain (HEY-324), as the tracker held it on 2026-12-23: each finding's title and the text its worker wrote, without the sentence and the Decisions the board adds. `LAST_TWO` are HEY-309's two
 * finds, from its pull request's "Found on the path" (its `found-on-path.json` was emptied once its Decisions declined them). Then a board over a fake tracker to replay it on.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../../lib/tmp-fixture.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { TicketSource } from "../../ticket-source/source.ts";
import { ticketDir } from "../../ticket-source/ticket-paths.ts";
import { FOUND_FILE } from "../found.ts";
import { loadLedger, saveLedger } from "../ledger.ts";
import { syncBoardFiling } from "../sweep.ts";

export type Written = Readonly<{ title: string; description: string; escalation?: string }>;

export const SCANNER: Written = { title: "blankComments is still quadratic on repeated unclosed JSX elements with braces or type arguments (x=<a>{ and x=<a<)",
  description: "Found while reviewing A11-690. In a .tsx file, `x=<a>{` repeated N times, and also `x=<a<`, is quadratic in blankComments, the same speed as before A11-690: N=30000 did not finish in 120 s. Neither input is among A11-690's three. Reproduce with src/lib/blank-comments.ts on a .tsx text." };
export const IN_HEAD: Written = { title: "blankComments is quadratic on repeated unclosed JSX elements inside a control statement's head (if(<a>{ and if(<a<)",
  description: "`src/lib/blank-comments.ts` in hey-proxie/toolchain. With `jsx: true`, `if(<a>{` or `if(<a<` repeated N times stays quadratic after HEY-257, which records and skips nothing while a control statement's head is open (a following `/` reads differently there). Measured with HEY-257's change: `if(<a>{` 2,540 ms at N=4,000 and 10,440 ms at N=8,000; `if(<a<` 1,913 ms and 7,803 ms." };
export const WRONG_NAME: Written = { title: "blankComments is quadratic on nested JSX elements closed by the wrong name (x=<a>{ N times, then }</b> N times)",
  description: "`src/lib/blank-comments.ts` in hey-proxie/toolchain. With `jsx: true`, `x=<a>{` repeated N times then `}</b>` repeated N times is quadratic: these readings do not run to the end of the text, so HEY-257's memory does not cover them. Measured with HEY-257's change: 4,362 ms at N=4,000 and 17,616 ms at N=8,000." };
export const BEFORE_PAREN: Written = { title: "blankComments is quadratic on repeated `if(<a>{)` and `if(<a<)`",
  description: "`src/lib/blank-comments.ts` in hey-proxie/toolchain, with `jsx: true`. A `)` follows each unclosed element inside a control statement's head, so what a reading does depends on the parentheses open around it, and it is not skipped.\n\nMeasured with HEY-269's change, at N=1,000 and N=2,000 repeats: `if(<a>{)` 336 ms and 990 ms; `if(<a<)` 207 ms and 940 ms. Before it (7cb6e7f): 243/903 ms and 155/707 ms. The growth is the same.\n\nA fix needs a memory of which parentheses a reading closed, and whether that changed what it read." };
export const UNBALANCED: Written = { title: "blankComments is quadratic on wrong-name JSX nesting whose braces leave the parentheses unbalanced",
  description: "`src/lib/blank-comments.ts` in hey-proxie/toolchain, `jsx: true`. `x=<a>{(` or `x=<a>{)` repeated N times then `}</b>` repeated N times, and `x=<a>{` then `)}</b>`, stay quadratic: HEY-270 remembers only braces that leave the parentheses as they found them. Measured at N=3,000: about 3.2 s for the first two inputs, the same before and after HEY-270. `if(<a>{` closed by `}</b>` is in the same group (from the HEY-270 plan). HEY-269's leftovers `if(<a>{)` and `if(<a<)` are filed separately. A fix needs a memory of what a reading does to the parentheses around it." };
export const LAST_TWO: readonly Written[] = [
  { title: "blankComments stays quadratic when a brace's `)` decides the next token (x=<a>{ closed by )/x}</b>)", description: "In `src/lib/blank-comments.ts`, `x=<a>{` closed by `)/x}</b>` or `)!}</b>`, repeated, stays quadratic (about 1.5 s at 2,000): braces whose `)` decides the next token are not remembered." },
  { title: "blankComments reads the tag after braces again at each level (x=<a b={ closed by }</b>)", description: "In `src/lib/blank-comments.ts`, `x=<a b={` closed by `}</b>`, repeated, stays quadratic (about 0.6 s at 2,000): the tag after the braces is read again at each level." },
];
/** The sentence of HEY-309's Decisions, word for word. */
export const NO_MORE_DECISION = "## Decisions (Owner (Claude, delegated by the chairman), 2026-12-23)\n\n* **Decision:** Reading 2, the departure is accepted: the plan's READ_AGAIN case for 'skipped braces inside others close a (' is invalid, since its braces close both ( and the old scanner keeps the comment, so it cannot tell the mistake apart. The replacement at src/lib/blank-comments-pathological.test.ts:139 is the accepted case. No further ticket is wanted for contrived inputs of blankComments that no real source file holds: the two inputs named under 'Found on the path' are accepted as they are.";

export const T0 = Date.UTC(2026, 11, 23, 0, 0);

type Tracker = ReturnType<typeof createFakeTracker>;

/** What a replay works on: the board's state, its clock and the runs on it. */
type Board = Readonly<{ ctx: PoolContext; stateDir: string; entries: Entry[]; clock: { ms: number }; said: string[] }>;

/** A board over a fake tracker holding HEY-257, changed by `over`, with a filing pass, the runs' files and the ledger. */
export function chainBoard(over: (tracker: Tracker) => Partial<TicketSource> = () => ({})) {
  const tracker = createFakeTracker([fakeTicket("HEY-257", { ...SCANNER })]);
  const board = boardOver(Object.assign({ ...tracker }, over(tracker)) as TicketSource), { stateDir } = board;
  return {
    stateDir, tracker, entries: board.entries, said: board.said,
    write: (key: string, findings: readonly Written[]) => writeRun(board, key, findings),
    run: (key: string, findings: readonly Written[]) => (writeRun(board, key, findings), pass(board)),
    forgetLines: () => saveLedger(stateDir, { ...loadLedger(stateDir), descent: {} }),
    descentOf: (key: string) => loadLedger(stateDir).descent?.[key],
    now: () => board.clock.ms,
  };
}

/** The keys the ledger of `board` records a filing under, each once. */
const filedKeys = (board: Board): string[] => [...new Set(Object.values(loadLedger(board.stateDir).filed).map((filed) => filed.key))];

/**
 * Write in `board` what the run of `key` found, and put the run on it.
 * @param board the board of the replay
 * @param key the run's ticket key
 * @param findings what it found
 */
function writeRun(board: Board, key: string, findings: readonly Written[]): void {
  const dir = ticketDir(board.ctx.settings, key);
  board.entries.push({ ticket: { key }, phase: "finished" } as unknown as Entry);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, FOUND_FILE), JSON.stringify(findings.map((each) => ({ existing: null, escalation: null, ...each }))));
}

/**
 * A pass of `board` a minute later, answering the keys it filed.
 * @param board the board of the replay
 */
async function pass(board: Board): Promise<string[]> {
  const before = new Set(filedKeys(board));
  const { clock } = board;
  clock.ms += 60_000;
  await syncBoardFiling(board.ctx, (line) => { board.said.push(line); });
  return filedKeys(board).filter((key) => !before.has(key));
}

/**
 * A board over `source`, with its state in a directory of its own.
 * @param source the tracker
 */
function boardOver(source: TicketSource): Board {
  const stateDir = tmpDir("descent-");
  const entries: Entry[] = [];
  const clock = { ms: T0 };
  const settings = { stateDir, filing: { afterHours: 6, dailyCap: 10 } };
  const ctx = { source, store: { get: () => ({ entries }), set: () => {} }, settings, now: () => clock.ms } as unknown as PoolContext;
  return { ctx, stateDir, entries, clock, said: [] };
}
