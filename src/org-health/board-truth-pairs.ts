/**
 * The board truth pair offers of a tick: which pairs of a row and a question the tick offers, the pairs file they are kept in, and the canary flag that switches them on.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";
import { machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";
import { BOARD_TRUTH_PAIRS_FILE, BOARD_TRUTH_PAIR_FLAG, boardTruthPairStep, boardTruthReading, type BoardTruthOffer, type BoardTruthPairs } from "./board-truth-and-access-readings.ts";
import { CANARY_STATE_FILE } from "./claim-and-tick-readings.ts";
import { MAX_REASON_CHARS } from "./thresholds.ts";

/** The state the pair offers read and write: the canary's file, which holds the flag, and `BOARD_TRUTH_PAIRS_FILE`, both in the state directory. */
export type BoardTruthPairIo = { readCanary: () => string | null; readPairs: () => string | null; writePairs: (text: string) => void; };

/** A pair key is the row number then the question name, as `boardTruthPairOffers` builds it (`5577wait-already-true`). */
const BOARD_TRUTH_PAIR_KEY = /^\d+[a-z][a-z-]*$/;

/**
 * The pair offers of this tick: `undefined` when the flag is OFF (or its state is unreadable, which reads OFF), so the set-keyed reading stands; otherwise the offers `boardTruthPairStep` makes, with the pairs file written.
 * A pairs file that cannot be read or written makes no offer this tick, and a failure never falls back to the set-keyed order, since a wrong state read would forget a pair already offered.
 * @param tick the tick's board audit, time, pair state and log
 * @param tick.audit the board audit, with its findings
 * @param tick.now the tick's time
 * @param tick.io the pair state's reads and writes
 * @param tick.log where the lines go, stderr by default
 */
export function boardTruthPairOffers({ audit, now, io, log = (line) => process.stderr.write(line) }: { audit: Parameters<typeof boardTruthReading>[0]["audit"]; now: number; io: BoardTruthPairIo; log?: (line: string) => void; }): BoardTruthOffer[] | undefined {
  if (audit === null || audit.findings.length === 0) return undefined;
  if (!isPairKeyOn(io, log)) return undefined;
  return offerPairs({ audit, now, io, log });
}

/**
 * Whether `BOARD_TRUTH_PAIR_FLAG` is on in the canary state `io` reads. An unreadable state reads OFF and is said through `log`.
 * @param io the pair state's reads and writes
 * @param log where the lines go
 */
function isPairKeyOn(io: BoardTruthPairIo, log: (line: string) => void): boolean {
  try {
    return machineryFlagOn(parseCanaryState(io.readCanary()), BOARD_TRUTH_PAIR_FLAG);
  } catch (error) {
    log(`org-health: ${CANARY_STATE_FILE} is unreadable (${String((error as Error).message).split("\n")[0].slice(0, MAX_REASON_CHARS)}); ${BOARD_TRUTH_PAIR_FLAG} reads OFF.\n`);
    return false;
  }
}

/** One tick's board audit with findings, and the state its pairs are kept in. */
type PairTick = { audit: NonNullable<Parameters<typeof boardTruthReading>[0]["audit"]>; now: number; io: BoardTruthPairIo; };

function offerPairs({ log, ...tick }: PairTick & { log: (line: string) => void; }): BoardTruthOffer[] {
  try {
    return recordPairStep(tick);
  } catch (error) {
    log(`org-health: ${BOARD_TRUTH_PAIRS_FILE} could not be read or written (${String((error as Error).message).split("\n")[0].slice(0, MAX_REASON_CHARS)}) -- no board order this tick; the next tick offers again.\n`);
    return [];
  }
}

function recordPairStep({ audit, now, io }: PairTick): BoardTruthOffer[] {
  const step = boardTruthPairStep({ pairs: parseBoardTruthPairs(io.readPairs()), present: audit.findings.map((f) => `${f.number}${f.question}`), now });
  io.writePairs(`${JSON.stringify(step.pairs, null, 1)}\n`);
  return step.offers;
}

/**
 * @param text the pairs file's text, `null` when it is absent
 * @returns the pairs file as it stands: `{}` when absent. A file that is not an object of pairs, or holds an entry that is not `{offers, lastSeen}` (a whole
 * count of at least 1, a finite clock), THROWS, because a pairs state read wrong would offer every standing pair again, or rewrite a NaN count that offers nothing.
 */
function parseBoardTruthPairs(text: string | null): BoardTruthPairs {
  if (text === null || text.trim() === "") return {};
  const raw = JSON.parse(text) as unknown;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${BOARD_TRUTH_PAIRS_FILE} is not an object of pairs`);
  for (const [pair, seen] of Object.entries(raw)) {
    if (!isPairEntry(pair, seen)) throw new Error(`${BOARD_TRUTH_PAIRS_FILE} entry "${pair}" is not {offers, lastSeen} for a row and question`);
  }
  return raw as BoardTruthPairs;
}

function isPairEntry(pair: string, seen: unknown): boolean {
  const { offers, lastSeen } = (typeof seen === "object" && seen !== null ? seen : {}) as { offers?: unknown; lastSeen?: unknown; };
  return BOARD_TRUTH_PAIR_KEY.test(pair) && typeof offers === "number" && Number.isInteger(offers) && offers >= 1
    && typeof lastSeen === "number" && Number.isFinite(lastSeen);
}

/**
 * @returns the IO of a real tick: an absent file is `null`, and a write goes through a rename so a killed tick leaves the old file whole (`realCanaryIo`'s rule).
 */
export function realBoardTruthPairIo(): BoardTruthPairIo {
  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);
  const pairsPath = () => stateEntryPath(BOARD_TRUTH_PAIRS_FILE);
  return {
    readCanary: () => read(stateEntryPath(CANARY_STATE_FILE)),
    readPairs: () => read(pairsPath()),
    writePairs: (text) => writeWholeFile(pairsPath(), text),
  };
}

function writeWholeFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}
