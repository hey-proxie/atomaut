/**
 * The github-allowances source of the board's signals (HEY-692). At each tracker refresh, at most every 2 minutes, it reads what is left of each App's allowances, sends them and the points each caller spent as figures, and lists each allowance that is
 * under 20% or cannot be read. An allowance with nothing left is not asked again before its reset. About 30 calls an hour in each allowance.
 * @module
 */
import { readFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

import { ghLedgerFiles } from "../../gh-ledger/ledger-files.ts";
import { parseLedger } from "../../gh-ledger/parse-ledger.ts";
import type { AllowanceAccount, AllowancePool, AllowanceReading } from "../../plugins/contracts/allowances.types.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../../reviewer/reviewer-gh-config-directory.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import { sendSamples } from "../failure-alerts/remote-write.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { accountsOf } from "./accounts.ts";
import type { AllowanceSeams, Board, Known, Looked, Sending } from "./github-allowances.types.ts";
import { pointFigures } from "./points.ts";
import { figuresOf, keyOf, signalsOf, standing } from "./readings.ts";

const SOURCE = "github-allowances";
const EVERY_MS = 2 * 60_000;

/** What each board last read, and when it looked. */
const BOARDS = new WeakMap<Board, Looked>();

const readLedger = async (path: string): Promise<string> => {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`github allowances: ${path} could not be read, so its calls are in no figure: ${messageOf(error)}`);
    return "";
  }
};

/** The call ledgers the points are counted from: the wrapper's, and the reviewer's in its own config directory. */
export const ledgerPaths = (): string[] => [...ghLedgerFiles(), join(REVIEWER_GH_CONFIG_DIR, "gh-calls.tsv")];

const liveSeams: AllowanceSeams = {
  accounts: () => accountsOf(hostFilePath(process.env, homedir())),
  ledgers: async () => {
    const texts = await Promise.all(ledgerPaths().map((path) => readLedger(path)));
    return texts.flatMap((text) => parseLedger(text));
  },
  send: sendSamples,
  say: log,
};

/**
 * Write the `github-allowances` signals and send the figures of `context`'s board. A code host with no allowances to read is asked nothing.
 * @param context the board
 * @param seams what the look runs through, where it is not the live one
 */
export async function syncGithubAllowances(context: Board, seams: Partial<AllowanceSeams> = {}): Promise<void> {
  if (context.codeHost.readAllowances === undefined) return;
  const board = BOARDS.get(context) ?? { at: -Infinity, known: new Map<string, Known>() };
  if (context.now() - board.at < EVERY_MS) return;
  BOARDS.set(context, board);
  board.at = context.now();
  await look(context, board.known, { ...liveSeams, ...seams });
}

async function look(context: Board, known: Map<string, Known>, seams: AllowanceSeams): Promise<void> {
  await readInto(context, known, seams);
  const held = known.values().toArray();
  writeSignals(context.settings.stateDir, signalsOf(held));
  await send(context, held, seams);
}

/** Reads into `known` the allowances of each account that are not spent, as the board of `context` finds its accounts through `seams`. */
async function readInto(context: Board, known: Map<string, Known>, seams: AllowanceSeams): Promise<void> {
  const now = context.now();
  const isSpent = (app: string, pool: AllowancePool): boolean => {
    const last = known.get(keyOf({ app, pool }));
    return last?.left === 0 && now < last.resetsAt;
  };
  const accounts = await seams.accounts();
  forgetUndeclared(known, accounts);
  const asked = accounts.map((account) => ({ ...account, pools: account.pools.filter((pool) => !isSpent(account.app, pool)) }));
  const readings = (await context.codeHost.readAllowances?.(asked)) ?? [];
  for (const read of readings) keep(known, read, now);
}

/** Drops from `known` what is held of an App that is not among the `accounts` the host file declares, so its signal clears. */
function forgetUndeclared(known: Map<string, Known>, accounts: readonly AllowanceAccount[]): void {
  const declared = new Set(accounts.map(({ app }) => app));
  const gone = known.entries().filter(([, { app }]) => !declared.has(app)).toArray();
  for (const [key] of gone) known.delete(key);
}

function keep(known: Map<string, Known>, read: AllowanceReading, now: number): void {
  const key = keyOf(read);
  known.set(key, standing(known.get(key), read, now));
}

function writeSignals(stateDirectory: string, signals: ReturnType<typeof signalsOf>): void {
  if (signals.length > 0 || loadSignals(stateDirectory).some(({ kind }) => kind.startsWith("github-allowance-"))) setSignals(stateDirectory, SOURCE, signals);
}

async function send(context: Board, known: readonly Known[], seams: AllowanceSeams): Promise<void> {
  const metrics = context.settings.monitoring?.metrics ?? null;
  if (metrics !== null) await trySend({ context, known, seams, metrics });
}

async function trySend({ context, known, seams, metrics }: Sending): Promise<void> {
  try {
    await sendFigures({ context, known, seams, metrics });
  } catch (error) {
    seams.say(`github allowances: the figures could not be sent to ${metrics}: ${messageOf(error)}`);
  }
}

async function sendFigures({ context, known, seams, metrics }: Sending): Promise<void> {
  const now = context.now();
  const host = hostname();
  const current = known.filter((each) => each.left === null || now < each.resetsAt);
  const entries = await seams.ledgers();
  const samples = [...figuresOf(host, current), ...pointFigures(host, entries, now)];
  await seams.send(metrics, samples, now);
}
