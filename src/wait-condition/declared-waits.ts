// @ts-check
/** The `Waiting-for:` conditions an item declares, and what the gate must read to judge them. Relative imports only: `work-gate.ts` imports this file before any build. */
import type { DeclaredWaits, ItemReference, ReleaseReference, WaitItem } from "../holds/wait-condition.types.ts";
import { parseWaits } from "./waiting-for-parsing.ts";
import type { ReadableWait, Wait } from "./waiting-for-parsing.types.ts";

/** What a PR hold writes beside its label, because a label holds no text: the newest comment carrying this line is the hold's reason. */
export const WAIT_MARKER = "<!-- pr-hold-until -->";

/** The states a wait may name. `manual` is not one of them: it is the absence of a condition, said out loud. */
export const WAIT_STATES = Object.freeze(["closed", "merged", "labelled", "unlabelled", "published", "latest-next", "tagged"]);

/** The states that name an ITEM (a row or a pull request); the others name a release fact. */
const ITEM_STATES = Object.freeze(["closed", "merged", "labelled", "unlabelled"]);

/**
 * @param wait the wait to test
 * @returns whether the wait names a row or a pull request, so it has a `number` and a `repo`
 */
export const isItemWait = (wait: Wait): wait is ReadableWait => ITEM_STATES.includes(wait.state);

/**
 * Every distinct reference the items' readable waits name, with the repo `null` for this one: what the gate must read.
 * @param items the items whose waits name the references
 * @returns the references the gate must read
 */
export function referencesOf(items: WaitItem[]): ItemReference[] {
  const seen = new Map();
  const waits = items.flatMap((item) => declaredWaitsOf(item).waits);
  for (const wait of waits) {
    if (isItemWait(wait)) seen.set(wait.key, { key: wait.key, repo: wait.repo, number: wait.number });
  }
  return seen.values().toArray();
}

/**
 * THE WAITS AN ITEM DECLARES: the newest hold-marker comment's if it has one (the PR's hold, said at the time it was taken, and
 * newer than the body), else the body's.
 * @param item the item whose waits are read
 * @returns the waits, and when the marker comment was made, in epoch ms
 */
export function declaredWaitsOf(item: WaitItem): DeclaredWaits {
  const marked = item.comments.filter((c) => c.body.includes(WAIT_MARKER)).toSorted((a, b) => b.createdAt - a.createdAt)[0];
  if (marked) return { waits: parseWaits(marked.body).map((wait) => ownedBy(item, wait)), markedAt: Number.isFinite(marked.createdAt) ? marked.createdAt : null };
  return { waits: parseWaits(item.body).map((wait) => ownedBy(item, wait)), markedAt: null };
}

/**
 * A BARE `#n` NAMES THE ITEM'S OWN REPOSITORY, not the first one's: `merged #148` on an `agent-org` pull request means `agent-org#148`, whose state differs
 * from `a11ign/a11ign#148`'s, and reading it against the first would lift or keep a hold on the wrong repository's answer. An item of the first repository carries no
 * `repo`, so its waits read exactly as before.
 * @param item the item the wait belongs to
 * @param wait the wait as parsed
 * @returns the wait, keyed to the item's own repository
 */
function ownedBy(item: WaitItem, wait: Wait): Wait {
  if (item.repo === undefined || !isItemWait(wait) || wait.repo !== null) return wait;
  return { ...wait, repo: item.repo, key: `${item.repo}#${wait.number}` };
}

/**
 * Every distinct RELEASE fact the items' waits name: a package's dist-tags or a tag of the remote, what the gate must read besides the items.
 * @param items the items whose waits name the releases
 * @returns the release facts the gate must read
 */
export function releaseReferencesOf(items: WaitItem[]): ReleaseReference[] {
  const seen = new Map();
  const waits = items.flatMap((item) => declaredWaitsOf(item).waits);
  for (const wait of waits) {
    if (wait.state === "tagged") seen.set(wait.key, { key: wait.key, kind: "tag", tag: wait.tag });
    else if (wait.state === "published" || wait.state === "latest-next") seen.set(wait.key, { key: wait.key, kind: "npm", pkg: wait.pkg });
  }
  return seen.values().toArray();
}
