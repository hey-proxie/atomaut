import { holdersOf, holderOrdersOf } from "../../pulls/pr-hold-state.ts";
import { readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../claims/claim-stall.ts";
import { WORKER_STATE_DIR, readDeclarations } from "../../agents/worker-state.ts";
import { readAgents } from "../../agents/herdr-agents.ts";
import { REVIEWER_STATE_DIR, labelsOf } from "../vocabulary.ts";

/** Where the hold-holder check (#4970) remembers, per hold, when its holder was first read idle and when it was woken and asked about. Beside the stall memory. */
export const HOLD_HOLDERS_FILE = "hold-holders.json";

/**
 * #4970: A HOLD ON A PULL REQUEST OUTLIVES NO HOLDER. The tick's step over the held pull requests it already read: a holder idle 30 minutes with no declared state, or whose session
 * no workspace carries, is woken ONCE; 30 minutes later, still idle or gone, `orchestrator` is asked to decide (`pr-hold-state.ts`'s `holderStep` is the reading). It COSTS NO `gh` CALL
 * (the pull requests are in hand) and makes one `herdr` listing when something is held. NEVER LIFTS A HOLD, and never throws: a refused pull-request list, a listing that is not the
 * whole org or declarations that cannot be read are silence, and the memory stays as it was.
 * @param options the tick's inputs, one field each below
 * @param options.prs the open pull requests the tick read, or null when that read was refused
 * @param options.now the clock in milliseconds, Date.now() by default
 * @param options.stateDir the reviewer state directory that holds the memory file
 * @param options.agents lists the agents running now, readAgents by default
 * @param options.log writes one line of trouble to stderr, by default
 */
export function holdHolderOrdersNow({ prs, now = Date.now(), stateDir = REVIEWER_STATE_DIR, agents = readAgents, log = (line: string) => process.stderr.write(line) }:
  { prs: any[] | null; now?: number; stateDir?: string; agents?: typeof readAgents; log?: (line: string) => void; }): any[] {
  try {
    return holdHolderOrdersOfTick({ prs, now, stateDir, agents, log });
  } catch (err) {
    log(`hold-holders: could not run (${String((err as Error)?.message ?? err).split("\n")[0].slice(0, 160)}) -- no order this tick.\n`);
    return [];
  }
}

type Orders = ReturnType<typeof holdHolderOrdersNow>;

type HoldHolderTick = Required<Parameters<typeof holdHolderOrdersNow>[0]>;

function holdHolderOrdersOfTick({ prs, now, stateDir, agents, log }: HoldHolderTick): Orders {
  if (prs === null) return [];
  const path = `${stateDir}/${HOLD_HOLDERS_FILE}`;
  const before = readJsonObject(path);
  const held = prs.some((pr) => holdersOf(labelsOf(pr)).length > 0);
  if (!held && Object.keys(before).length > 0) writeJsonObject(path, {});
  if (!held) return [];
  return heldHolderOrders({ prs, now, stateDir, agents, log, path, before });
}

type HeldHolders = Omit<HoldHolderTick, "prs"> & { prs: NonNullable<HoldHolderTick["prs"]>; path: string; before: ReturnType<typeof readJsonObject> };

function heldHolderOrders({ prs, now, stateDir, agents, log, path, before }: HeldHolders): Orders {
  const declarations = readDeclarations(`${stateDir}/${WORKER_STATE_DIR}`);
  if (declarations === null) {
    log("hold-holders: the worker-state directory could not be read -- no hold is judged idle this tick.\n");
    return [];
  }
  const { orders, memory } = holderOrdersOf({ prs, agents: agents(), declarations: declarations.byClaimant, memory: before, now });
  if (JSON.stringify(memory) !== JSON.stringify(before)) writeJsonObject(path, memory);
  return orders;
}
