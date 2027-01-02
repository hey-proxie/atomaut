// @ts-check
/**
 * Which held filings an action names (HEY-265). An action takes an id, or a prefix of one that names exactly one filing it can act on and is at least {@link PREFIX_CHARS} characters long: a held finding's id is `found:<run key>:` and 64 hex characters. A detector item's id ends in its
 * target, so a prefix that stops inside a number names none: `…/pull/5` is not `…/pull/50`. Nor does a shared reason's own id name a later round of it (HEY-720).
 */
import { SAME_REASON_PREFIX } from "../../sibling-results/proposal.ts";
import { groupHeld, groupOf } from "../held/held.ts";
import type { HeldEntry, HeldGroup } from "../held/held.types.ts";
import type { Body, NamedGroup, NamedGroups, Refusal, Resolved, ResolvedId, Unheld } from "../route.types.ts";
import { refuse } from "./answers.ts";

/** The fewest characters of a prefix that names a held id. */
export const PREFIX_CHARS = 12;

/** The most filings one release or dismissal names. */
export const ACTION_MAX = 50;

/**
 * The ids of the filings of a named group, but the one it was named by. PURE.
 * @param named the group, and the id the caller gave
 */
export const othersOf = (named: NamedGroup): string[] => named.group.members.map(({ id }) => id).filter((each) => each !== named.id);

/** The actions on held filings alone. */
export const HELD_ONLY: Unheld = { items: [], unknown: (named) => `${named} is not a held filing: filings lists the held ones` };

/**
 * The group of each filing `body` names, each group once, by the first of its ids named; or the refusal of the first id that names none.
 * @param held the filings that wait
 * @param body the request's JSON: `id`, or `ids`
 * @param unheld what else the action can name, which is never grouped: its titles would change which held filings are alike
 */
export function namedGroups(held: readonly HeldEntry[], body: Body, unheld: Unheld): NamedGroups | Refusal {
  const { id, ids } = body;
  if (id !== undefined && ids !== undefined) return { refusal: refuse(400, "name either id or ids, not both") };
  if (ids !== undefined && !isActionList(ids)) return { refusal: refuse(400, `ids must name 1 to ${ACTION_MAX} held filings`) };
  const resolved = (ids ?? [id]).map((named) => resolve([...held, ...unheld.items], named, unheld.unknown));
  const refused = resolved.find((each) => "refusal" in each);
  if (refused !== undefined && "refusal" in refused) return refused;
  const named = resolved.map((each) => (each as ResolvedId).id).map((each) => ({ id: each, group: groupFor(held, unheld.items, each) }));
  return { groups: named.filter(({ group }, index) => named.findIndex((other) => other.group.id === group.id) === index) };
}

/**
 * Whether `ids` is a list of as many ids as one action takes. PURE.
 * @param ids what the caller named
 */
const isActionList = (ids: unknown): ids is readonly unknown[] => Array.isArray(ids) && ids.length > 0 && ids.length <= ACTION_MAX;

/**
 * The id among `filings` that `named` names: the id itself, or the one id it is a prefix of.
 * @param filings the filings that the action can name
 * @param named what the caller named
 * @param unknown the sentence that refuses an id that names none
 */
export function resolve(filings: readonly HeldEntry[], named: unknown, unknown: Unheld["unknown"]): Resolved {
  if (typeof named !== "string" || named === "") return { refusal: refuse(400, "id must be a held filing's id, or a prefix of one of at least 12 characters") };
  if (filings.some(({ id }) => id === named)) return { id: named };
  const matches = named.length < PREFIX_CHARS ? [] : filings.filter((entry) => entry.id.startsWith(named) && !doesStopInNumber(entry, named) && !isLaterRound(entry, named));
  if (matches.length === 1) return { id: matches[0].id };
  if (matches.length > 1) return { refusal: refuse(409, `${named} is the start of ${matches.length} ${matches.every(({ runKey }) => runKey !== null) ? "held filings" : "filings"}: name more of the id`) };
  return { refusal: refuse(404, unknown(named)) };
}

/**
 * Whether `prefix` of a detector item's id ends part way through a number, and so is the whole of another target's (`…/pull/5` of `…/pull/50`). A finding's id ends in a hash, which may be cut anywhere. PURE.
 * @param entry a filing whose id starts with `prefix`
 * @param prefix what the caller named
 */
const doesStopInNumber = (entry: HeldEntry, prefix: string): boolean => entry.runKey === null && /\d$/.test(prefix) && /^\d/.test(entry.id.slice(prefix.length));

/**
 * Whether `entry` is a later round of the shared reason `named`: an id a person saw and decided must not act on a question they have not seen. PURE.
 * @param entry a filing whose id starts with `named`
 * @param named what the caller named
 */
const isLaterRound = (entry: HeldEntry, named: string): boolean => named.startsWith(SAME_REASON_PREFIX) && /^:\d+$/.test(entry.id.slice(named.length));

/**
 * The group of `id`: its own when it is not held, else its group among `held`.
 * @param held the held filings that are not marked
 * @param unheld what else the action can name
 * @param id an id of one of them
 */
function groupFor(held: readonly HeldEntry[], unheld: readonly HeldEntry[], id: string): HeldGroup {
  const alone = unheld.find((entry) => entry.id === id);
  return alone === undefined ? (groupHeld(held).find(({ members }) => members.some((member) => member.id === id)) as HeldGroup) : groupOf([alone]);
}
