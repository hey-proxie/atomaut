/**
 * `atomaut improve` (HEY-642): `rank` the repeated problems and `list` the attempts on record, which only read, `propose`, which tries a patch on one of them, a person's or a model's, and
 * `publish`, which opens a qualified one as a draft.
 */
import { parseArgs } from "node:util";

import { DAY_MS, DAYS_KEPT } from "../retro-figures/record.ts";
import { tidyFolders } from "./folders.ts";
import { attemptsOf, readLedger } from "./ledger.ts";
import type { ProposalAsk } from "./propose.types.ts";
import type { PublishAsk } from "./publish/publish.types.ts";
import { rankingOf } from "./rank.ts";
import { CAUSE_PREFIX, readRankInput } from "./sources.ts";
import type { AnswerOptions, Board, BoardOf, Proposing, Publishing, SpendWords } from "./sources.types.ts";
import { listText, rankText } from "./text.ts";

export const USAGE = `usage: atomaut improve rank [--days=<1 to ${DAYS_KEPT}, 28 when not given>]\n       atomaut improve list\n       atomaut improve propose --problem=<fingerprint> [--patch=<file> --hypothesis=<text>] [--days=<n>] [--plan=<plan.json>] [--repo=<atomaut checkout>] [--live --max-usd=<n>]\n       atomaut improve publish <id> [--repo=<atomaut checkout>]`;

const DEFAULT_DAYS = 28;

/** What `atomaut improve` prints for `argv` over the files of `board` at `now`, where `proposing` and `publishing` are what those two run with. THROWS the usage for what it does not take. */
export async function improveAnswer(argv: readonly string[], board: BoardOf, { now = Date.now(), proposing = hostProposing, publishing = hostPublishing }: AnswerOptions = {}): Promise<string> {
  const [name, ...rest] = argv;
  if (name === "list" && rest.length === 0) return list(tidied(board(), now));
  if (name === "rank") return rank(daysOf(rest), tidied(board(), now), now);
  if (name === "propose") return proposed(proposalOf(rest), tidied(board(), now), proposing);
  if (name === "publish") return published(publicationOf(rest), tidied(board(), now), publishing);
  throw new Error(USAGE);
}

/** `board`, with what is over at `now` of its proposals' folders removed. */
function tidied(board: Board, now: number): Board {
  tidyFolders(board.stateDir, now);
  return board;
}

/** The host's own, over `board`. Loaded only by `propose`, so `rank` and `list` load neither the evaluator nor the compiler. */
const hostProposing: Proposing = async (board) => {
  const [{ runHost }, { hostEvaluator }] = await Promise.all([import("../../ticket-eval/run/host.ts"), import("./evaluator.ts")]);
  const host = { ...runHost(), stateDir: board.stateDir };
  return { board, now: Date.now, toolRoot: host.toolRoot, evaluator: hostEvaluator(host, (text) => { process.stdout.write(text); }) };
};

async function proposed(ask: ProposalAsk, board: Board, proposing: Proposing): Promise<string> {
  const [{ propose }, dependencies] = await Promise.all([import("./propose.ts"), proposing(board)]);
  return propose(ask, dependencies);
}

/** The host's own, over `board`. Loaded only by `publish`. */
const hostPublishing: Publishing = async (board) => {
  const [{ hostCodeHost }, { runAcceptanceCommand }, { runHost }] = await Promise.all([
    import("./publish/code-host.ts"), import("../../acceptance-commands/suite-and-checkout-commands/acceptance-command-runner.ts"), import("../../ticket-eval/run/host.ts"),
  ]);
  const accept = (command: string, checkout: string): number => runAcceptanceCommand(command, { cwd: checkout });
  return { board, now: Date.now, toolRoot: runHost().toolRoot, environment: process.env, codeHost: hostCodeHost, accept };
};

async function published(ask: PublishAsk, board: Board, publishing: Publishing): Promise<string> {
  const [{ publish }, dependencies] = await Promise.all([import("./publish/publish.ts"), publishing(board)]);
  return publish(ask, dependencies);
}

/** What `publish` is asked by `argv`. THROWS the usage unless it names one proposal. */
function publicationOf(argv: string[]): PublishAsk {
  const { values, positionals } = parseArgs({ args: argv, options: { repo: { type: "string" } }, allowPositionals: true });
  if (positionals.length !== 1) throw new Error(`publish needs the id of one proposal, which \`atomaut improve list\` shows\n${USAGE}`);
  return { id: positionals[0], repo: values.repo ?? null };
}

/** What `propose` is asked by `argv`. THROWS the usage on a word it does not take or one it needs and has not. */
export function proposalOf(argv: string[]): ProposalAsk {
  const text = { type: "string" } as const;
  const { values } = parseArgs({ args: argv, options: { problem: text, patch: text, hypothesis: text, days: text, plan: text, repo: text, live: { type: "boolean" }, "max-usd": text } });
  const { problem, patch = null, hypothesis = "", plan = null, repo: repository = null } = values;
  if (problem === undefined || (patch === null) !== (hypothesis.trim() === "")) throw new Error(`propose needs --problem, and --patch with --hypothesis, or neither for a model to write both\n${USAGE}`);
  if (problem.startsWith(CAUSE_PREFIX)) throw new Error(`${problem} is a reason that places of a product share: a line in the worker's brief does not mend it, so propose takes no ${CAUSE_PREFIX} problem`);
  return { fingerprint: problem, patch, hypothesis: hypothesis.trim(), days: daysFrom(values.days), plan, repo: repository, maxUsd: spendOf({ isLive: values.live === true, asked: values["max-usd"] }) };
}

/** The most an attempt may spend, as `asked` with `--max-usd`: null for a simulated one, which `isLive` is false for. */
function spendOf({ isLive, asked }: SpendWords): number | null {
  if (!isLive && asked === undefined) return null;
  const maxUsd = Number(asked);
  if (!isLive || !Number.isFinite(maxUsd) || maxUsd <= 0) throw new Error(`--live goes with --max-usd=<n>, the most the attempt may spend\n${USAGE}`);
  return maxUsd;
}

function list({ stateDir }: Board): string {
  const lines = readLedger(stateDir);
  return listText(attemptsOf(lines));
}

function daysOf(argv: string[]): number {
  const { values } = parseArgs({ args: argv, options: { days: { type: "string" } } });
  return daysFrom(values.days);
}

function daysFrom(asked: string | undefined): number {
  const days = Number(asked ?? DEFAULT_DAYS);
  if (!Number.isSafeInteger(days) || days < 1 || days > DAYS_KEPT) throw new Error(`--days is a whole number from 1 to ${DAYS_KEPT}, the days the record keeps\n${USAGE}`);
  return days;
}

async function rank(days: number, board: Board, now: number): Promise<string> {
  const { input, notRead } = await readRankInput(board, now - days * DAY_MS, now);
  return rankText(rankingOf(input), attemptsOf(readLedger(board.stateDir)), notRead);
}
