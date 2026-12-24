/**
 * The engineer role an order is spawned into: the first absent standing role, else a spare seat named for its row or pull request, and the refusal that says why neither.
 */
import { ONE_SHOT_SPAWN_CAUSES } from "../../sessions/orchestrator-one-shot.ts";
import { CEO_ONE_SHOT_SPAWN_CAUSES } from "../../sessions/ceo-one-shot.ts";
import { SPARE_FAMILIES, familyMember } from "../../pulls/arm-pr.ts";
import { PULL_REQUEST_SPAWN_CAUSES, SPAWN_CAUSES, pullRequestOfOrder, rowMention, type RowRef } from "../exit-and-limits.ts";
import { rowRefOfOrder } from "./order-row-ref.ts";


/**
 * Which engineer ROLE a refused order may be given a fresh process for, or why none may.
 *
 * A ROLE, NOT AN INSTANCE NAME, AND THAT IS #1951's RULING RATHER THAN A SHORTCUT HERE. `session:<name>` is
 * a ROUTING ADDRESS: `arm-pr`'s `LIVE_SESSIONS` is `sessions.json`'s `live` names and refuses a label
 * outside it, `row-claim`'s B2 caps ONE ROW IN BUILD PER SESSION, and `laneReason`/`runnerReason` compare a
 * label suffix to that same string. So a process named `eng-1783` starts fine and can do NOTHING: every
 * write it would make is refused for a name the roster does not carry. The process is disposable; the
 * address is not. That is why this returns a roster name and never mints one.
 *
 * ONLY AN ABSENT ROLE IS SPAWNABLE, and the other states are refused each for its own reason rather than by
 * omission:
 *
 *   idle/done  `route` already took it. This is only reached on a refusal.
 *   working    a process is mid-task under that address, and B2 counts ROWS per address -- a second
 *              process sharing it could not claim anything, and would write `session:<role>` comments
 *              beside the one that is working. Lending a busy address buys a refusal and an ambiguity.
 *   blocked    the process is stopped behind a question nobody will answer (`blockedSessions`; measured on
 *              `worker-capture` and row #1335, found only by the chairman reading a terminal). Its address
 *              is probably free, but closing its pane to reuse the label would destroy the only record of
 *              what it asked -- which is exactly what `work-tick` prints `BLOCKED <name>` for a human to
 *              read.
 *   unknown    herdr's own word for a pane with NO agent. Starting one THERE is the right repair and is not
 *              this: `readAgents` returns labels and statuses, never pane ids, so reaching that pane needs
 *              a call this function does not make -- and creating a SECOND workspace under the same label
 *              would make `route`'s `agents.find((a) => a.label === label)` ambiguous, leaving the roster
 *              holding two rows for one address and picking whichever herdr listed first.
 *
 * DETERMINISTIC among equals -- the first absent role in `roster` order, never a random pick, for `route`'s
 * own stated reason: a wake that cannot be reproduced from the same two inputs cannot be explained after
 * the fact.
 *
 * THE ROSTER MUST HOLD ROLES THAT NOBODY RUNS, OR THIS NEVER FIRES (#2279). Every standing engineer role is
 * permanently occupied, so "the first ABSENT role" was empty by construction and the pilot could start only
 * after a standing session died -- which reported live as three UNDELIVERED orders in a row. `sessions.json`
 * therefore declares a spare engineer FAMILY (`worker-<n>` for n from 4, marked `spare`) with no standing
 * process: an address for an instance to answer to, since two processes under one address would share one B2
 * budget.
 *
 * THERE IS NO CEILING (#2403, the chairman, 2026-09-24). The roster was a list of five and its size was the
 * bound, lifted by an edit once somebody read the refusal in a log. Now, when every address in `roster` holds
 * a process, {@link spareLabelForRow} names the spare for the order's ROW (`worker-<row>`, #2469), so the bound is
 * the orders `route` could not place, one per tick (`MAX_SPAWNS_PER_TICK`), for rows `spawnClaimability` finds
 * claimable -- and no count appears here. A spare is ENDED when its row closes (`endFinishedSpares`, #2323), so
 * its address is free again should that row reopen, and the same row is then given the same name.
 *
 * AN ADDRESS THAT HOLDS A PROCESS IS REFUSED, never shared (#2469): a counter-named instance that is running
 * keeps its name and drains out (`withSpareInstances` still offers it work), so a row whose own address is taken
 * waits, with the address and its status in the reason.
 *
 * A DRAINED ROLE IS NEVER SPAWNED INTO (#2324), even when absent: `row-claim` refuses it a claim, so an instance
 * started under its address could read the order, be refused, and sit there holding the address.
 *
 *
 *
 * @param order the order to spawn for
 * @param order.session the session the order is addressed to
 * @param order.causeKey the cause's key, which names the row and its tracker ({@link rowRefOfOrder})
 * @param [order.cause] the order's cause, when it carries one
 * @param agents the agents running now, by label and status
 * @param options the engineer labels, in the order they should be offered work, and the roles the drain holds back now
 * @param options.roster engineer labels, in the order they should be offered work
 * @param [options.drained] the roles the drain holds back now
 */
export function spawnableRole(order: { session: string; causeKey: string; cause?: string; }, agents: { label: string; status: string; }[], options: { roster: string[]; drained?: readonly string[]; }): { role: string; } | { refusal: string; } {
  const { roster, drained = [] } = options;
  if (order.session !== "engineers") {
    return { refusal: `no spawn: the pilot covers the engineer pool, and this order is addressed to `
      + `"${order.session}"` };
  }
  const refusal = pilotCauseRefusal(order);
  if (refusal !== null) return { refusal };
  const listed = listedRole(order, { roster, agents, drained });
  if (listed !== undefined) return { role: listed };
  return spareRoleOf(order, { roster, agents, drained });
}

/**
 * The refusal of an order whose cause is not a pilot cause, or null when it is one. A red pull request is named for itself (agent-org#1520), and a one-shot run never takes a standing role's address (#832).
 * @param order the order to test
 * @param order.session the session the order is addressed to
 * @param order.causeKey the cause's key, which names the row and its tracker
 * @param order.cause the order's cause, when it carries one
 * @returns the refusal, or null
 */
function pilotCauseRefusal(order: { session: string; causeKey: string; cause?: string; }): string | null {
  const oneShot = ONE_SHOT_SPAWN_CAUSES.includes(String(order.cause)) || CEO_ONE_SHOT_SPAWN_CAUSES.includes(String(order.cause));
  if (SPAWN_CAUSES.includes(String(order.cause)) || oneShot || isPullRequestSpawnOrder(order)) return null;
  return `no spawn: "${order.cause ?? "an order carrying no cause"}" is not a pilot cause (${[...SPAWN_CAUSES, ...PULL_REQUEST_SPAWN_CAUSES].join(", ")})`;
}

/**
 * The spare seat an order is given when no standing role is listed for it: the address its row or pull request is named for, or the refusal that says why there is none.
 * A pull request's number names its spare the way a row's does: one family, so a row and a pull request with the same number name one address, and the holder check refuses the second while the first holds a process.
 * @param order the order to spawn for
 * @param order.session the session the order is addressed to
 * @param order.causeKey the cause's key, which names the row and its tracker
 * @param order.cause the order's cause, when it carries one
 * @param seats the roster, the agents running now, and the roles the drain holds back
 * @returns the role, or the refusal
 */
function spareRoleOf(order: { session: string; causeKey: string; cause?: string; }, seats: RosterSeats): { role: string; } | { refusal: string; } {
  const { roster, agents, drained } = seats;
  const seen = roster.map((label) => `${label}=${agents.find((a) => a.label === label)?.status}`).join(", ");
  const ref = isPullRequestSpawnOrder(order) ? pullRequestOfOrder(order) : rowRefOfOrder(order);
  const label = ref === null ? null : spareLabelForRow({ row: ref.number, key: ref.key });
  if (label === null) {
    return { refusal: `no spawn: all ${roster.length} engineer roles hold a process (${seen}) and this order names `
      + "no row a spare could be named for, or `sessions.json` declares no spare family to name it in (#2469). A "
      + "busy, blocked or agentless one is not reused, and `spawnableRole` says why for each" };
  }
  return spareSeatOf({ order, label, ref }, agents, drained);
}

/** The roster as the drain leaves it: the labels in offer order, the agents running now, and the roles held back. */
type RosterSeats = { roster: string[]; agents: { label: string; status: string; }[]; drained: readonly string[]; };

/**
 * The first ABSENT role in `roster` order, or `undefined` when none is offered: a one-shot orchestrator run is
 * never given a standing role's address (#832), and a pull request is named for itself (#1520) -- both take a spare below.
 * @param order the order to spawn for
 * @param seats the roster, the agents running now, and the roles the drain holds back
 * @returns the listed role, or `undefined` when none is offered
 */
function listedRole(order: Parameters<typeof spawnableRole>[0], seats: RosterSeats): string | undefined {
  return ONE_SHOT_SPAWN_CAUSES.includes(String(order.cause)) || CEO_ONE_SHOT_SPAWN_CAUSES.includes(String(order.cause)) || isPullRequestSpawnOrder(order) ? undefined : seats.roster.find((label) => !seats.agents.some((a) => a.label === label) && !seats.drained.includes(label));
}

/** The order's spare seat as the roster leaves it: the label the spare family names for it, and the row or pull request that name comes from. */
type SpareSeat = { order: { session: string; causeKey: string; cause?: string; }; label: string; ref: RowRef | null; };

/**
 * The spare seat an order takes when no standing role is listed: refused when the address already holds a process or
 * is drained (#2469) -- a second process under one address would share one B2 budget, so the order waits.
 * @param seat the order, the label named for it, and the row or pull request that name comes from
 * @param agents the agents running now, by label and status
 * @param drained the roles the drain holds back now
 * @returns the role, or the refusal when the address is held
 */
function spareSeatOf(seat: SpareSeat, agents: { label: string; status: string; }[], drained: readonly string[]): { role: string; } | { refusal: string; } {
  const holder = agents.find((a) => a.label === seat.label);
  if (holder !== undefined || drained.includes(seat.label)) {
    const pullRequest = isPullRequestSpawnOrder(seat.order);
    return { refusal: `no spawn: "${seat.label}" is the address ${pullRequest ? "pull request" : "row"} ${seat.ref === null ? "" : rowMention(seat.ref)} would be named, and it `
      + `${holder === undefined ? "is drained" : `already holds a process (${holder.status})`} -- a second process `
      + "under one address would share one B2 budget, so the order waits for that process to end (#2469)" };
  }
  return { role: seat.label };
}

/**
 * Is this a red-check order for a pull request the pilot may start an engineer for (agent-org#1520): addressed to `engineers`, a cause in
 * {@link PULL_REQUEST_SPAWN_CAUSES}, and a key that names its pull request. Such an order carries no row, so nothing about it is claimed.
 * @param order the order to test
 * @param order.session the session the order is addressed to
 * @param order.causeKey the cause's key, which names its pull request
 * @param order.cause the order's cause, when it carries one
 */
export function isPullRequestSpawnOrder(order: { session: string; causeKey?: string; cause?: string; }): boolean {
  return order.session === "engineers" && PULL_REQUEST_SPAWN_CAUSES.includes(String(order.cause))
    && pullRequestOfOrder({ cause: order.cause, causeKey: order.causeKey ?? "" }) !== null;
}

/**
 * The address a spare engineer for `row` answers to: the family's prefix and the ROW's number -- `worker-2469` for
 * row #2469 -- or `null` when there is no row to name it for, the roster declares no family, or the number falls
 * below the family's `from` (a name {@link familyNumber} would not recognise, so nothing could route to it) (#2469).
 *
 * A ROW OF ANOTHER TRACKER IS NAMED WITH ITS KEY (#4685): `worker-agent-org-481` for agent-org#481, the name `row-claim`'s `claimNames`
 * gives it, because `worker-481` already means the first tracker's row 481 and one name for two rows is one `session:` label on two
 * issues (and one B2 budget). The key is the repository's, so the name is a pure function of (key, row) and never equals a first-tracker
 * row's. The family's `from` floors the first tracker's numbers only ({@link familyMember}). A name that {@link familyMember} would not
 * read back as the same (key, row) is `null`, so no spare is named that the roster, `withSpareInstances` and the teardown could not see.
 *
 * NAMED FOR THE ROW, NEVER COUNTED (`ceo`'s ruling on #2407, section 2). A counter name was reused across unrelated
 * rows (`worker-4` held six), so nobody reading the ledger or a herdr list could tell which row a name meant; a
 * spare holds ONE row (#2407), so the row is the name and it stays true. A pure function of the row: whether the
 * address is already held is {@link spawnableRole}'s to answer, because that needs the agents and this does not.
 * ONE family is declared, and the first is the one named from.
 * @param args the row, the tracker's key and the spare families
 * @param args.row the row the spare is named for, or null when there is none
 * @param args.key the tracker's key, or "" for the first tracker
 * @param args.families the roster's spare families, a parameter so a test can hand it a fixture
 */
export function spareLabelForRow(args: { row: number | null; key?: string; families?: readonly { prefix: string; from: number; }[]; }): string | null {
  const { row, key = "", families = SPARE_FAMILIES } = args;
  const family = families[0];
  if (family === undefined || row === null) return null;
  const label = `${family.prefix}${key === "" ? "" : `${key}-`}${row}`;
  const member = familyMember(label, families);
  return member !== null && member.key === key && member.number === row ? label : null;
}
