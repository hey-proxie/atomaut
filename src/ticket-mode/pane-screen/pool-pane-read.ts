// @ts-check
import { herdrReason } from "../../agents/herdr-agents.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { runPlace } from "../pool/pool-state.ts";
import { agentTargetAsync } from "../pool-resume/agent-pane.ts";
import type { Phase } from "../queue/queue-entries-and-outcomes.ts";
import { redact } from "../remote-access/remote/reason-redaction.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import type { PaneReadRequest, PaneTail } from "./pool-pane-read.types.ts";

/** herdr could not read a run's pane: the message names herdr, and its reason is redacted. */
export class PaneReadFailureError extends Error {
  override name = "PaneReadFailureError";
}

/**
 * The last `lines` lines of the terminal of `key`'s run, or null when the board has no run of `key`. A run with no workspace (queued, or ended and closed) answers `text: null` with why, and asks herdr nothing.
 * THROWS {@link PaneReadFailureError} when herdr cannot read it, with herdr's reason redacted.
 * It only reads: what a person types goes through `pool-pane-input.ts`. It is the one read of a run's history, and it holds no loop: the board's goes on while herdr answers.
 * @param context the pool's context
 * @param key the ticket key of the run
 * @param lines how many lines from the end to read
 */
export async function readPaneTail(context: PoolContext, key: string, lines: number): Promise<PaneTail | null> {
  const entry = context.store.get().entries.find((each) => each.ticket.key === key);
  if (entry === undefined) return null;
  const place = { key, phase: entry.phase, workspace: entry.workspace ?? null, pane: entry.pane ?? null };
  if (entry.workspace === undefined) return { ...place, text: null, why: noPaneWhy(key, entry.phase, "to read") };
  return { ...place, ...(await readPaneText({ ctx: context, key, entry, lines })) };
}

async function readPaneText({ ctx, key, entry, lines }: PaneReadRequest): Promise<Pick<PaneTail, "pane" | "text">> {
  try {
    const target = await agentTargetAsync(ctx, runPlace(ctx, entry));
    return { pane: target, text: await terminalsOf(ctx).read(target, { part: "history", lines }) };
  } catch (error) {
    throw new PaneReadFailureError(`herdr could not read ${key}'s pane: ${redact(herdrReason(error))}`);
  }
}

/**
 * Why a run that holds no workspace has no pane for `doing`, which is `to read` or `to type into`. PURE.
 * @param key the ticket key of the run
 * @param phase the run's phase
 * @param doing what the pane was wanted for, such as `to read`
 */
export function noPaneWhy(key: string, phase: Phase, doing: string): string {
  if (phase === "queued") return `${key} is queued: its run has no terminal yet`;
  if (phase === "starting") return `${key} is starting: its terminal is not open yet`;
  return `${key}'s run has ended and its workspace is closed, so there is no terminal ${doing}`;
}
