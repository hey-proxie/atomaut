/** `atomaut improve` (HEY-642): `rank` the repeated problems, and `list` the attempts on record. Both only read. */
import { parseArgs } from "node:util";

import { DAY_MS, DAYS_KEPT } from "../retro-figures/record.ts";
import { attemptsOf, readLedger } from "./ledger.ts";
import { rankingOf } from "./rank.ts";
import { readRankInput } from "./sources.ts";
import type { Board, BoardOf } from "./sources.types.ts";
import { listText, rankText } from "./text.ts";

export const USAGE = `usage: atomaut improve rank [--days=<1 to ${DAYS_KEPT}, 28 when not given>]\n       atomaut improve list`;

const DEFAULT_DAYS = 28;

/** What `atomaut improve` prints for `argv` over the files of `board` at `now`. THROWS the usage for what it does not take. */
export async function improveAnswer(argv: readonly string[], board: BoardOf, now: number = Date.now()): Promise<string> {
  const [name, ...rest] = argv;
  if (name === "list" && rest.length === 0) return list(board());
  if (name === "rank") return rank(daysOf(rest), board(), now);
  throw new Error(USAGE);
}

function list({ stateDir }: Board): string {
  const lines = readLedger(stateDir);
  return listText(attemptsOf(lines));
}

function daysOf(argv: string[]): number {
  const { values } = parseArgs({ args: argv, options: { days: { type: "string", default: String(DEFAULT_DAYS) } } });
  const days = Number(values.days);
  if (!Number.isSafeInteger(days) || days < 1 || days > DAYS_KEPT) throw new Error(`--days is a whole number from 1 to ${DAYS_KEPT}, the days the record keeps\n${USAGE}`);
  return days;
}

async function rank(days: number, board: Board, now: number): Promise<string> {
  const { input, notRead } = await readRankInput(board, now - days * DAY_MS, now);
  return rankText(rankingOf(input), attemptsOf(readLedger(board.stateDir)), notRead);
}
