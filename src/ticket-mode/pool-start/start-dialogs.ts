/**
 * The start dialogs Claude Code raises on a new run's folder, which the pool answers as they appear after a start (`settleStart`, `didAnswerStartDialog`).
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { agentTargetAsync } from "../pool-resume/pool-resume.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { readRunner, START_READ_MS } from "./agent-pane-start.ts";
import type { AnswerSend, DialogAnswer, ShownScreen, StartDialog } from "./start-dialogs.types.ts";

/**
 * THE TWO DIALOGS CLAUDE CODE RAISES ON A FOLDER IT HAS NOT SEEN, and the only screens the pool answers. `--dangerously-skip-permissions` does not
 * skip them (measured 2026-10-13): a new git worktree asks whether its folder is trusted, and one under a directory whose `CLAUDE.md` imports a
 * file above it (`@AGENTS.md`) asks whether to allow that import. The pool made the worktree and the person declared where worktrees go, so it
 * answers yes to these two, for its own worktree only, a bounded number of times. Any other screen is left for the person, as waiting, except a Claude Code safety prompt, which the pool answers No (`pool-decline.ts`).
 */
const START_DIALOGS: readonly StartDialog[] = [
  { heading: "Is this a project you created or one you trust?", ownFolder: true },
  { heading: "Allow external CLAUDE.md file imports?", ownFolder: false },
];

const MAX_DIALOG_ANSWERS = 4;

const squash = (text: string): string => text.replaceAll(/\s+/g, "");

/** The runs whose start dialog is being answered, by pool. */
const dialogsBeingAnswered = new WeakMap<PoolContext, Set<string>>();

/**
 * Just after a start, answer the start dialogs as they appear, rather than one per tick: a few short waits, then the tick takes over. The pane is the one just opened, which herdr lists under the run's label: a pane
 * the entry held before this start is not it.
 * @param context the pool
 * @param started the place of the run just started
 */
export async function settleStart(context: PoolContext, started: RunPlace): Promise<void> {
  const place = withoutKeys(started, "pane");
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (await didSettleAttempt(context, place)) return;
  }
}

async function didSettleAttempt(context: PoolContext, place: RunPlace): Promise<boolean> {
  const { session, startedHere, wait } = context;
  await wait(1500);
  const agents = await readAgentsAsync({ run: readRunner(context), ...session });
  const status = agents?.find((agent) => agent.label === place.name)?.status;
  if (status !== undefined && ["working", "idle", "done"].includes(status)) {
    startedHere.delete(place.name);
    return true;
  }
  await didAnswerStartDialog(context, place);
  return false;
}

/**
 * Answer a start dialog on this run's pane, if one is showing and the run has answers left. True when it answered. The agent is reached by its pane, never its name (A11-279). One answer at a time for a run: the settling after a start and the watch can both reach its dialog, and the pane is read and the keys sent without holding the loop.
 * @param context the pool
 * @param place the run's place, with its pane
 */
export async function didAnswerStartDialog(context: PoolContext, place: RunPlace): Promise<boolean> {
  const { name } = place;
  const answering = dialogsBeingAnswered.get(context) ?? new Set<string>();
  dialogsBeingAnswered.set(context, answering);
  if (answering.has(name)) return false;
  answering.add(name);
  return await didAnswerWhileHeld({ ctx: context, place, answering });
}

async function didAnswerWhileHeld({ ctx: context, place, answering }: DialogAnswer): Promise<boolean> {
  try {
    return await didAnswerOnce(context, place);
  } finally {
    answering.delete(place.name);
  }
}

/**
 * Read the run's pane once and answer the dialog on it, if there is one. The pane was read without holding the loop, so the settling after a start and the watch can both have read this dialog: only the one that still finds the count it started from answers.
 * @param context the pool
 * @param place the run's place, with its pane
 */
async function didAnswerOnce(context: PoolContext, place: RunPlace): Promise<boolean> {
  const { answered, startedHere } = context;
  const { name, folder } = place;
  if (!startedHere.has(name)) return false;
  const count = answered.get(name) ?? 0;
  if (count >= MAX_DIALOG_ANSWERS) return false;
  const shown = await readScreen(context, place);
  if (shown === null || !isStartDialog(shown.screen, folder) || ((answered.get(name) ?? 0) !== count)) return false;
  answered.set(name, count + 1);
  return await didSendAnswer({ ctx: context, name, target: shown.target, count });
}

async function readScreen(context: PoolContext, place: RunPlace): Promise<ShownScreen | null> {
  const { herdrCall, settings } = context;
  try {
    const target = await agentTargetAsync(context, place);
    return { target, screen: await herdrCall(["--session", settings.herdrSession, "agent", "read", target, "--source", "visible"], START_READ_MS) };
  } catch {
    return null;
  }
}

async function didSendAnswer({ ctx: context, name, target, count }: AnswerSend): Promise<boolean> {
  const { answered, herdrCall, settings } = context;
  try {
    await herdrCall(["--session", settings.herdrSession, "agent", "send-keys", target, "down", "enter"], START_READ_MS);
    return true;
  } catch (error) {
    answered.set(name, count);
    throw error;
  }
}

/**
 * Is the pane showing one of {@link START_DIALOGS} for `worktree`? A trust dialog must name the worktree, which a pane may wrap across lines. PURE.
 * @param screen the text the pane shows
 * @param worktree the worktree the dialog must name
 */
export function isStartDialog(screen: string, worktree: string): boolean {
  return START_DIALOGS.some(({ heading, ownFolder }) => screen.includes(heading) && (!ownFolder || squash(screen).includes(squash(worktree))));
}
