// @ts-check
/** module: a running seat that sits idle with a large context is compacted, so the next order does not wait behind the compaction */
import type { ListedAgent } from "../../../agents/herdr-agents.ts";
import { herdrRefusal, rootPaneOf } from "../../../agents/herdr-agents.ts";
import { atRefusalLevel } from "../../../herdr-agents/prompt-refusals.ts";
import { log } from "../../pool/pool-state.ts";
import { compactThresholdFor } from "../../seat-prompt/compact-threshold.ts";
import type { CompactedSeat } from "../seat.types.ts";
import { LIAISON_CONTEXT, LIAISON_IDLE_BEFORE_COMPACT_MS } from "../seat-transcript.ts";

/** The idle time of one board's seat, kept between sweeps. */
export class IdleCompaction {
  #idleSince: number | null = null;
  readonly #seat: CompactedSeat;

  constructor(seat: CompactedSeat) {
    this.#seat = seat;
  }

  /**
   * Compact a running seat that has sat idle for {@link LIAISON_IDLE_BEFORE_COMPACT_MS} and whose last turn is over {@link compactThresholdFor} its model, so the compaction is not left for the
   * next order to wait behind. Said once, and a refusal said too.
   * @param seat the workspaces herdr lists with the seat's label
   */
  async whenIdle(seat: readonly ListedAgent[]): Promise<void> {
    if (!this.#idleLongEnough(seat)) return;
    const turn = LIAISON_CONTEXT.lastTurn(this.#seat.folder);
    if (turn === null || turn.cacheRead <= compactThresholdFor(turn.model)) return;
    this.#idleSince = null;
    const workspace = seat.find((agent) => agent.paneless !== true && agent.workspace !== undefined)?.workspace;
    if (workspace !== undefined) await this.#compact(rootPaneOf(workspace), turn.cacheRead);
  }

  /** Whether the `seat` (the workspaces herdr lists with its label) has been idle, at every sweep, for {@link LIAISON_IDLE_BEFORE_COMPACT_MS}. */
  #idleLongEnough(seat: readonly ListedAgent[]): boolean {
    const isIdle = seat.some((agent) => agent.paneless !== true && (agent.status === "idle" || agent.status === "done"));
    if (isIdle) this.#idleSince ??= this.#seat.context.now();
    else this.#idleSince = null;
    return this.#idleSince !== null && this.#seat.context.now() - this.#idleSince >= LIAISON_IDLE_BEFORE_COMPACT_MS;
  }

  /** Send the seat in `pane` `/compact`, saying so with `tokens`, its last cache read; a refusal is said and left for the next sweep. Herdr is asked by pane: it answers `agent_not_found` to a name. */
  async #compact(pane: string, tokens: number): Promise<void> {
    try {
      await this.#seat.call(["--session", this.#seat.session, "agent", "prompt", pane, "/compact"], { resent: true });
      log(`liaison: compacted while idle, at ${tokens} tokens (session ${this.#seat.session})`);
    } catch (error) {
      this.#seat.say(atRefusalLevel(`liaison: not compacted: ${herdrRefusal(error)}`, error));
    }
  }
}
