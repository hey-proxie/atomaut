/**
 * The worker profile of a claimed row (its agent label, its route or the Haiku trial), the routes resolved for the rows a tick may start, and the one-shot lanes' wrappers.
 */
import { routeEngineer, type Routed } from "../../routes/engineer-route.ts";
import { decisionLogPathFrom, decisionSwitchesPath } from "../../decisions/decision-provider.ts";
import { agentTierProfile, hasAgentLabel } from "../../agents/agent-label.ts";
import { haikuTierProfile, type TierProfile } from "../../worker-profile.ts";
import { HOME_SETTINGS } from "../../project/project-config.ts";
import { REPO } from "../../project/project-identity.ts";
import { withOrchestratorOneShot } from "../../sessions/orchestrator-one-shot.ts";
import { withCeoOneShot } from "../../sessions/ceo-one-shot.ts";
import { firstLine } from "../../agents/herdr-agents.ts";
import { rows } from "../../plugins/rows.ts";
import { defaultGh, rowMention, type RowRef } from "../exit-and-limits.ts";
import { rowRefOfOrder } from "../pull-request-spawn-orders.ts";
import { trackerRepositoryOf } from "../fyi-queue.ts";
import type { RouteKey } from "./spawn-claimability-and-refusals.ts";
/**
 * THE PROFILE OF A CLAIMED ROW, or `null` for the ordinary one, for the row `ref` names. Its `readRow` reads the row from its OWN tracker, `routes` are the tick's resolved routes and
 * `switchPath` is the Haiku trial's switch. An `agent:` label (2026-12-06: which PRODUCT the row is assigned to, `agent-label.ts`) DECIDES FIRST, before any route and the Haiku trial
 * alike: a route is a claude cost rung (#4629), and a row that names its product is not a claude cost question. Reading the label first is the only order that works in production:
 * `routesForStarts` resolves a route for every row it looks at and `routeEngineer` always answers one, so a route consulted first would shadow the label on every row within
 * `ROUTE_AHEAD` (PR review, 2026-12-06). With no agent label, the route decides, then the `tier:haiku` label alone (a11ign/a11ign#4382); the Haiku trial stays the first tracker's,
 * a keyed row's `tier:haiku` being another row's there.
 *
 * A ROW THAT CANNOT BE READ GETS THE ORDINARY PROFILE, EVEN WITH A ROUTE IN THE MAP, and the log says so. That is the fail-safe outcome, not a fail-open one: every label this reads
 * can only LOWER the worker (`tier:haiku`, a cheaper route rung) or SWAP its product (`agent:`), and the refusing labels (`lane:ceo`, `needs:chairman`, a CI Region) only refuse
 * those lowerings -- each refusal yields exactly this ordinary profile. So an unread row is never granted a lowering or another product, and it gets what a refused label gets.
 * Refusing the spawn instead would release a row whose claim has already landed over a read that failed. The chairman's decision, recorded in A11-561's Decisions (2026-12-06).
 */
export function tierOfRow(ref: RowRef, { readRow, switchPath, routes }: { readRow: (row: number, key?: string) => RowForTier; switchPath?: string; routes?: ReadonlyMap<RouteKey, Routed> }): TierProfile | null {
  const read = readForTier(ref, readRow);
  if (read === null) return null;
  if (hasAgentLabel(read.labels)) return agentTierProfile({ number: ref.number, ...read }, { log: sayOnStderr });
  const routed = routes?.get(routeKeyOf(ref));
  if (routed !== undefined) return routedProfile(ref, routed);
  return ref.key === "" ? haikuTierProfile({ number: ref.number, ...read }, { switchPath, log: sayOnStderr }) : null;
}

/** The row `ref` names, read with `readRow`, or `null` -- said on stderr -- when the read fails. */
function readForTier(ref: RowRef, readRow: (row: number, key?: string) => RowForTier): RowForTier | null {
  try {
    return readRow(ref.number, ref.key);
  } catch (err) {
    sayOnStderr(`wake: could not read ${rowMention(ref)} for the tier and agent checks (${firstLine(err)}) -- the ordinary profile.`);
    return null;
  }
}

/** The profile the route `routed` resolved for the row `ref`, said on stderr. */
function routedProfile(ref: RowRef, routed: Routed): TierProfile | null {
  sayOnStderr(`wake: ${rowMention(ref)} routed ${routed.route} via ${routed.via} (${routed.why}).`);
  return routed.profile;
}

/** Writes `line` to stderr, the tick's log. */
function sayOnStderr(line: string): void {
  process.stderr.write(`${line}\n`);
}

export function routeKeyOf({ key, number }: RowRef): RouteKey {
  return key === "" ? number : `${key}#${number}`;
}

export type RowForTier = { labels: string[]; body: string; title?: string };

/**
 * #1533: THE TWO ONE-SHOT LANES' WRAPPERS, each handed the row readers the tick reads with. A wrapper given no reader converts NO row (it fails closed), which is what the
 * orchestrator's lane did after #1527 until this passed them; `readRow` is a parameter so a test stubs the read, and the tick takes the default.
 *
 * @param orders the start orders the lanes take their rows from
 * @param options the lanes' seams, each optional
 * @param options.enabled whether the lane is on
 * @param options.readRow the reader of a row, `readRowForTier` by default
 */
export function withOneShotLanes<T extends { session: string; cause?: string; causeKey: string; }>(orders: readonly T[], { enabled, readRow = readRowForTier }: {
  enabled?: () => boolean;
  readRow?: (row: number, key?: string) => RowForTier;
} = {}): readonly T[] {
  return withCeoOneShot(withOrchestratorOneShot(orders, { enabled, rowOf: rowRefOfOrder, readRow }), { enabled, rowOf: rowRefOfOrder, readRow });
}

/**
 * The title, labels and body of a row, one `gh` read; THROWS when it fails, and {@link tierOfRow} says so.
 *
 * @param row the row's number
 * @param key the tracker key the row is in, `""` for the first tracker
 */
export function readRowForTier(row: number, key = ""): RowForTier {
  const repo = key === "" ? REPO : trackerRepositoryOf(key);
  if (repo === null) throw new Error(`the project declares no tracker "${key}"`);
  return rows().labelsBodyTitleOf({ repo, number: row, run: defaultGh });
}

/** How many of the tick's start orders are routed ahead: a tick starts one engineer (`MAX_SPAWNS_PER_TICK`) and a chairman row may start more, so this is not the whole shelf. */
export const ROUTE_AHEAD = 3;

/**
 * #4629: THE ROUTE OF EACH ROW THE TICK MAY START, resolved BEFORE the (synchronous) delivery, keyed by {@link routeKeyOf}. Another tracker's row is routed too (a11ign/agent-org#756):
 * it is read from THAT tracker, filed under its keyed ref and logged under `row-<key>-<n>`, so it neither takes nor gives the route of the first tracker's row of the same number.
 * A row that cannot be read or routed is simply absent, and then {@link tierOfRow} does what it did before. Never throws: the route lowers cost and must not cost a start.
 *
 * @param orders the start orders, whose rows are routed
 * @param options the seams the routes go through
 * @param options.host the host the provider runs on
 * @param options.ledgerPath the ledger the decisions are logged in
 * @param options.readRow the reader of a row, `readRowForTier` by default
 * @param options.route the router, `routeEngineer` by default
 * @param options.projectDir the project whose decision switches apply, `HOME_SETTINGS` by default
 * @param options.switchPath the Haiku trial's switch file
 */
export async function routesForStarts(orders: readonly { causeKey: string }[], { host, ledgerPath, readRow = readRowForTier, route = routeEngineer, projectDir = HOME_SETTINGS, switchPath }: {
  host: Parameters<typeof routeEngineer>[1]["host"]; ledgerPath: string; readRow?: (row: number, key?: string) => RowForTier; route?: typeof routeEngineer; projectDir?: string; switchPath?: string;
}): Promise<Map<RouteKey, Routed>> {
  const refs = orders.map(rowRefOfOrder).filter((ref): ref is RowRef => ref !== null).slice(0, ROUTE_AHEAD);
  const deps = { host, switchesPath: decisionSwitchesPath(projectDir), logPath: decisionLogPathFrom(ledgerPath), haikuSwitchPath: switchPath };
  const found = await Promise.all(refs.map((ref) => routeOfStart(ref, { readRow, route, deps })));
  return new Map(found.filter((entry) => entry !== null));
}

type StartRouting = { readRow: (row: number, key?: string) => RowForTier; route: typeof routeEngineer; deps: Parameters<typeof routeEngineer>[1] };

/** The route of the start row `ref`, read and routed with `routing`, or `null` -- said on stderr -- when it cannot be read or routed. Never throws. */
async function routeOfStart(ref: RowRef, routing: StartRouting): Promise<readonly [RouteKey, Routed] | null> {
  try {
    return await routeOfRead(ref, routing.readRow(ref.number, ref.key), routing);
  } catch (err) {
    sayOnStderr(`wake: could not route ${rowMention(ref)} (${firstLine(err)}) -- the ordinary profile.`);
    return null;
  }
}

/**
 * The route of the row `ref` whose labels, body and title `read` holds, asked of the provider `routing` names. AN AGENT-LABELLED ROW IS NOT ROUTED (PR review, 2026-12-06): routes are claude
 * cost rungs, and the row has named its product -- `tierOfRow` decides it from the label before any route, so routing it would only spend a provider question on an answer nothing
 * reads and log a "routed" line the spawn then ignores. The row is left out of the map, and the log says which product decided instead.
 */
async function routeOfRead(ref: RowRef, read: RowForTier, routing: StartRouting): Promise<readonly [RouteKey, Routed] | null> {
  if (hasAgentLabel(read.labels)) {
    sayOnStderr(`wake: ${rowMention(ref)} carries an agent: label -- not routed; the label decides the worker (routes are claude cost rungs).`);
    return null;
  }
  const row = { number: ref.number, ...(ref.key === "" ? {} : { key: ref.key }), title: read.title ?? "", labels: read.labels, body: read.body };
  return [routeKeyOf(ref), await routing.route(row, routing.deps)] as const;
}
