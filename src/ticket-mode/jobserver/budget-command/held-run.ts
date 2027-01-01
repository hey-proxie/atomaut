// @ts-check
/**
 * A command run under its share: the share is waited for, the command run, and the share given back however it ends.
 *
 * IN A REVIEW, whose sandbox can start no scope, the command is held by the review's own cap (HEY-610, `review-cap/`): it starts with the highest out-of-memory score, and one that is stopped for memory is told so.
 */
import { reasonOfWait } from "../../../suite-slots/suite-slot-wait-report.ts";
import { cappedCommandOf, reviewCapOf } from "../../review-cap/capped-command.ts";
import { bookedCoresWords } from "../booking/learnt-cores.ts";
import type { Shared, SuiteWaitNoted } from "../budget-command.types.ts";
import type { Ask, CommandDependencies, Share } from "../index.types.ts";
import { shareOf } from "../share/budget-share.ts";
import type { Refused } from "../share/budget-share.types.ts";
import { runCommand } from "./command-start.ts";
import { namedWait } from "./lease-ask.ts";
import { refused } from "./replies.ts";
import { givesBackWords, oneCoreWords, shareWords } from "./share-words.ts";
import { isTerminatedForMemory, killedWords, sliceOomCount } from "./stop-words.ts";

/** How a command ends that SIGKILL ended, as the kernel ends one past its memory cap. */
const KILLED_EXIT = 137;

/** Take the share for what `shared` asks over `dependencies`, run its command with it, and give it back. */
export async function runShared(dependencies: CommandDependencies, shared: Shared): Promise<number> {
  const { ask, scope } = shared;
  const share = await namedWait(dependencies, () => shareWhenFree(dependencies, shared));
  if ("refused" in share) return refused(dependencies, share.refused);
  dependencies.err(shareWords(share, ask, { isCapped: scope?.isCapped === true, goesBack: scope !== null }) + oneCoreWords(shared.oneProcess));
  const kind = givesBackWords(ask);
  if (kind !== null) dependencies.err(kind);
  if (share.learnt !== undefined) dependencies.err(`budget: ${bookedCoresWords(share.jobs, share.learnt)}`);
  sayUncapped(dependencies, shared);
  return underShare(dependencies, share, shared);
}

/** The share of what `shared` asks over `dependencies`, waited for: the `ask`, in its `scope` when it has one. */
async function shareWhenFree(dependencies: CommandDependencies, { ask, scope }: Shared): Promise<Share | Refused> {
  const asked: Ask = { ...ask, ...(scope !== null && { scope: scope.name }), wait: true, capsApart: true };
  return ask.suite === true ? await suiteShare(dependencies, asked) : await shareOf(dependencies, asked);
}

/** The share of `asked`, a suite's, over `dependencies`: its wait is recorded for those who read who waits, once the board says it waits, and in the log of waits once it is over (HEY-552). */
async function suiteShare(dependencies: CommandDependencies, asked: Ask): Promise<Share | Refused> {
  const wait: SuiteWaitNoted = {};
  try {
    return await shareOf(dependencies, asked, (reason) => {
      wait.over ??= dependencies.suiteWait?.(reason, async () => await reasonOfWait(dependencies.connect, asked.pid));
    });
  } finally {
    wait.over?.();
  }
}

/** Say on the stderr of `dependencies` what holds the command of `shared` to memory, when it is in a run and has no scope that does. */
function sayUncapped(dependencies: CommandDependencies, shared: Shared): void {
  const { ask, inRun, scope } = shared;
  if (inRun && scope === null) dependencies.err(`budget: ${ask.name} gets no scope here, so ${reviewCapOf(dependencies, shared) === null ? "it runs without a memory cap" : "this review's memory cap holds it"}`);
  if (scope?.isCapped === false) dependencies.err(`budget: ${ask.name} gets no memory cap here: systemd-run refuses one`);
}

/** Run the `command` over `dependencies`, in its `scope`, with what `share` holds and the marker of the run `ask` names, and close the share however it ends; `shared` is what was asked. */
async function underShare(dependencies: CommandDependencies, share: Share, shared: Shared): Promise<number> {
  try {
    return await runHeld(dependencies, share, shared);
  } finally {
    share.close();
  }
}

/** Run the `command` over `dependencies` with the environment of `share`, in its `scope` when it has one, held to the share's memory, and say why it was killed when it was; `shared` is what was asked. */
async function runHeld(dependencies: CommandDependencies, share: Share, shared: Shared): Promise<number> {
  const review = cappedCommandOf(dependencies, shared);
  const oomBefore = sliceOomCount(dependencies);
  const ended = await runCommand(dependencies, share, shared);
  const stoppedInReview = review?.stopWords(shared.ask.name, share, ended) ?? null;
  if (stoppedInReview !== null) return stoppedFor(dependencies, stoppedInReview);
  const code = (await isTerminatedForMemory(dependencies, shared.scope, ended)) ? KILLED_EXIT : ended;
  if (code === KILLED_EXIT) dependencies.err(await killedWords(dependencies, share, { ...shared, oomBefore, isTerminated: code !== ended }));
  return code;
}

/** Say over `dependencies` the `line` of a command that was stopped for memory, and answer its exit code. */
function stoppedFor(dependencies: CommandDependencies, line: string): number {
  dependencies.err(line);
  return KILLED_EXIT;
}
