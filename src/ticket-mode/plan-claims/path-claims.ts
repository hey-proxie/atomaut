// @ts-check
/** Texts in, texts out: no file is read here. */

import { SCAFFOLD_DIRS } from "../../host/scaffold-directories.ts";
import { otherTicketFolder } from "../board-view/file-holds/other-ticket-folder.ts";
import type { OtherTicketFolder } from "../board-view/file-holds/other-ticket-folder.types.ts";
import type { Order } from "./batch-order.types.ts";
import { parsePaths } from "./overlap.ts";
import type { ClaimHolder, ClaimRowCandidate, ClaimsMiss, FolderClaimMiss, HeldClaim, PlannedPaths } from "./path-claims.types.ts";
import { stepPathsOf } from "./plan-step-sections.ts";

/**
 * Beside a planning run's outcome file: the paths other queued and running tickets hold, as the brief printed them. The board writes it from the same array as the brief, and the stop hook and the settle step check the
 * plan's folder claims against it, so the plan is judged against what the planner was shown. No worker may write it.
 */
export const CLAIMS_GIVEN_FILE = "claims-given.json";
/**
 * Beside a planning run's outcome file: written by the stop hook when it asked the planner, once, to narrow a folder claim. Its presence ends the retry, and the settle step reads it to say on the card that the
 * retry was made. The board removes it when it prepares a run. No worker may write it.
 */
export const CLAIMS_RETRIED_FILE = "claims-retried.json";

/**
 * Whether a prefixed path counts: it names something, and it is not the scaffolding every ticket writes under a name of its own (the board's overlap wait ignores the same ones).
 * @param path the repository-prefixed path to test
 */
const isCounted = (path: string): boolean => {
  const [, inRepository] = split(path);
  return inRepository !== "" && SCAFFOLD_DIRS.every((directory) => !inRepository.startsWith(directory));
};

/**
 * The repository of a prefixed path, and the path inside it.
 * @param path the repository-prefixed path to split
 */
function split(path: string): readonly [string, string] {
  const cut = path.indexOf(":");
  return [path.slice(0, cut), path.slice(cut + 1)];
}

const isFolder = (path: string): boolean => path.endsWith("/");

/**
 * The order of two strings by their code units, as the default sort orders them.
 * @param one the first string
 * @param other the second string
 */
const compareCodeUnits = (one: string, other: string): number => (one < other ? -1 : Number(one > other));

/**
 * Each directory of `planPaths` that other tickets in `claims` also write into: for every held path that is the directory or lies inside it, in the same repository. A directory nobody else holds anything in is not a
 * miss, nor is a file, nor a directory that another ticket's directory holds. The result lists each directory once, in the plan's order. PURE.
 * The board's settle step (`pool-settle.ts`) and the planner's Stop hook (`hook.ts`) both run this check, so the planner is held to exactly the rule the board applies and can narrow a claim in its own session.
 * Only a directory claim is refused: two tickets that name the same file share it for real, and the board's overlap wait sequences them.
 * @param planPaths the paths the plan claims
 * @param claims the paths other tickets hold, with their keys
 */
export function folderClaimMisses(planPaths: readonly string[], claims: readonly HeldClaim[]): FolderClaimMiss[] {
  const folders = new Set(planPaths.filter((path) => isCounted(path) && isFolder(path))).values().toArray();
  return folders
    .map((folder) => ({ folder, holders: claimHoldersIn(folder, claims) }))
    .filter(({ holders }) => holders.length > 0);
}

/**
 * The tickets that hold paths inside `folder`, each with those paths once, and only the tickets that hold some.
 * @param folder the directory the plan claims
 * @param claims the paths other tickets hold, with their keys
 */
function claimHoldersIn(folder: string, claims: readonly HeldClaim[]): ClaimHolder[] {
  return claims
    .map(({ key, paths }) => ({ key, paths: new Set(paths.filter((held) => isCounted(held) && isWithin(folder, held))).values().toArray() }))
    .filter(({ paths }) => paths.length > 0);
}

/**
 * Whether `held` is `folder` or lies inside it, in the same repository.
 * @param folder the directory the plan claims
 * @param held a path another ticket holds
 */
function isWithin(folder: string, held: string): boolean {
  const [repository, inFolder] = split(folder);
  const [heldRepository, inHeld] = split(held);
  return repository === heldRepository && inHeld.startsWith(inFolder);
}

/**
 * The paths the `plan` of the ticket `key` claims: those its text names, without any in another ticket's folder, whose claim holds nothing. PURE.
 * @param plan the plan's text
 * @param key the ticket the plan is of
 */
export function planClaimPaths(plan: string, key: string): string[] {
  return namedPaths(plan).filter((path) => otherTicketFolder(key, path) === null);
}

/**
 * Each folder of another ticket that the `plan` of the ticket `key` names a path in, once, in the plan's order. PURE.
 * @param plan the plan's text
 * @param key the ticket the plan is of
 */
export function otherTicketFolders(plan: string, key: string): OtherTicketFolder[] {
  const found = namedPaths(plan).flatMap((path) => otherTicketFolder(key, path) ?? []);
  return new Map(found.map((each) => [each.folder, each])).values().toArray();
}

/**
 * The paths a `plan`'s text names: every `## Paths` bullet and every step section's bullets, each once. PURE.
 * @param plan the plan's text
 */
function namedPaths(plan: string): string[] {
  return [...new Set([...parsePaths(plan), ...Object.values(stepPathsOf(plan)).flat()])];
}

const quote = (text: string): string => `\`${text}\``;
const inRepository = (path: string): string => split(path)[1];
const listed = (items: readonly string[]): string => new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(items);

/**
 * The reason the board refuses a plan that still claims such a folder after the stop hook's one automatic retry (`claims-retried.json`) asked the planner to narrow it: it says that retry was made. PURE.
 * @param misses the folders the plan still claims
 */
export function folderClaimRetriedRefusal(misses: readonly FolderClaimMiss[]): string {
  return `${folderClaimRefusal(misses)} One automatic retry was made, asking for narrower paths, and the plan still claims ${listed(misses.map(({ folder }) => quote(folder)))}`;
}

/**
 * The reason the board refuses a plan that claimed such a folder. PURE.
 * @param misses the folders the plan claims
 */
export function folderClaimRefusal(misses: readonly FolderClaimMiss[]): string {
  return `the plan claims a folder that other queued or running tickets also write into. ${folderClaimAsk(misses)}`;
}

/**
 * What the board and the hook say to a planner whose plan claims a folder other tickets write into: each folder, who else writes in it and where, and the narrower forms. PURE.
 * @param misses the folders the plan claims that other tickets write into
 */
export function folderClaimAsk(misses: readonly FolderClaimMiss[]): string {
  return misses.map(missAsk).join(" ");
}

/**
 * The words for one directory: who else writes into it, with their paths, and the narrower forms to claim.
 * The check cannot know which files a planner will write in a folder, so the words name the other ticket's paths and a narrower form, and invent no path.
 * @param miss a folder the plan claims that other tickets write into
 * @param miss.folder the directory the plan claims
 * @param miss.holders the other tickets that write into it, with their paths
 */
function missAsk({ folder, holders }: FolderClaimMiss): string {
  const who = holders.map(({ key, paths }) => `${key} (${paths.map((path) => quote(inRepository(path))).join(", ")})`);
  const own = quote(`${inRepository(folder)}<feature>/`);
  return `${quote(folder)} is a folder ${listed(who)} also ${holders.length === 1 ? "writes" : "write"} into. Claim the files this ticket writes there, or a folder of its own such as ${own}, instead.`;
}

/**
 * The paths other tickets hold, as the planning brief prints them: grouped by repository, one line for each ticket holding something in it, such as
 * `- A11-196 (running): \`atomaut:ui/src/shell/App.tsx\`, …`. A planner told that nothing is held says so. PURE.
 * The list the check is run against is the one this prints, `claims-given.json` being written from the same array, so the brief, the hook and the settle step can never disagree.
 * @param claims the paths other tickets hold, with their keys and states
 */
export function claimsText(claims: readonly HeldClaim[]): string {
  const held = claims.map(({ key, state, paths }) => ({ key, state, paths: paths.filter(isCounted) })).filter(({ paths }) => paths.length > 0);
  if (held.length === 0) return "No other queued or running ticket holds a path.";
  const repos = new Set(held.flatMap(({ paths }) => paths.map((path) => split(path)[0]))).values().toArray().toSorted(compareCodeUnits);
  return repos.map((repository) => {
    const lines = held
      .map(({ key, state, paths }) => ({ key, state, here: paths.filter((path) => split(path)[0] === repository) }))
      .filter(({ here }) => here.length > 0)
      .map(({ key, state, here }) => `- ${key} (${state}): ${here.map(quote).join(", ")}`);
    return `### ${repository}\n\n${lines.join("\n")}`;
  }).join("\n\n");
}

/**
 * What the other tickets of a batch hold from `key`'s side, as claims: each sibling's plan paths, unless `order` (the batch's `order.json`, null when there is none yet) sequences it with `key`, since a ticket that
 * waits for another is not run beside it. PURE.
 * @param key the ticket whose claims the siblings are checked against
 * @param plans the batch's planned tickets, each with its plan paths
 * @param order the batch's order, or null when there is none yet
 */
export function siblingClaims(key: string, plans: readonly PlannedPaths[], order: Order | null): HeldClaim[] {
  return plans.filter((plan) => plan.key !== key && plan.paths.length > 0 && (order === null || !isSequenced(order, key, plan.key)))
    .map((plan) => ({ key: plan.key, state: "planned in this batch", paths: plan.paths }));
}

/**
 * Whether the batch's order sequences `first` and `second` on purpose: one is `after` the other, directly or through the tickets between them.
 * @param order the batch's order
 * @param first one ticket
 * @param second the other ticket
 */
function isSequenced(order: Order, first: string, second: string): boolean {
  return isReachableInOrder(order, first, second) || isReachableInOrder(order, second, first);
}

function isReachableInOrder(order: Order, from: string, to: string): boolean {
  const seen = new Set<string>();
  const queue = [from];
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    if (afterOf(order, key).includes(to)) return true;
    enqueueUnseen(queue, seen, afterOf(order, key));
  }
  return false;
}

function afterOf(order: Order, key: string): readonly string[] {
  return order.get(key)?.after ?? [];
}

function enqueueUnseen(queue: string[], seen: Set<string>, nexts: readonly string[]): void {
  for (const next of nexts) { if (!seen.has(next)) queue.push(next); seen.add(next); }
}

/**
 * The text of `claims-given.json` as a list of held claims, or null when it is not one. PURE.
 * @param text the file's text
 */
export function parseClaimsGiven(text: string): HeldClaim[] | null {
  try {
    return claimsOf(JSON.parse(text));
  } catch {
    return null;
  }
}

function claimsOf(parsed: unknown): HeldClaim[] | null {
  if (!Array.isArray(parsed)) return null;
  const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
  const rows = parsed.map((row: ClaimRowCandidate | null) => (typeof row?.key === "string" && typeof row.state === "string" && isStrings(row.paths)
    ? { key: row.key, state: row.state, paths: row.paths } : null));
  return rows.every((row) => row !== null) ? rows : null;
}

/**
 * What the stop hook says to a planner whose plan claims what it should not: for each of `misses` its plan folder and what to change, that this is the one automatic retry, and that the file `outcome` is written again last.
 * @param misses what each ticket's plan claims that it should not
 * @param outcome the name of the outcome file the planner writes last
 */
export function claimsRetryAsk(misses: readonly ClaimsMiss[], outcome: string): string {
  const asks = [sharedFoldersAsk(misses), otherFoldersAsk(misses)].filter((ask) => ask !== null);
  return `${asks.join("\n\n")}\nThis is the one automatic retry: change the plan file, then write ${outcome} again as the last thing you do.`;
}

/**
 * The part of the retry that asks for a narrower claim of folders other tickets write into, or null when the plans of `misses` claim none.
 * @param misses what each ticket's plan claims that it should not
 */
function sharedFoldersAsk(misses: readonly ClaimsMiss[]): string | null {
  const lines = misses.filter(({ folders }) => folders.length > 0).map(({ key, planDir, folders }) => `${key} (plan in ${planDir}): ${folderClaimAsk(folders)}`);
  return lines.length === 0 ? null : `the plan claims a folder that other queued or running tickets also write into:\n${lines.join("\n")}\nNarrow each claim in the plan file's \`## Paths\` section (and in its step sections). A plan that still claims such a folder goes to a person.`;
}

/**
 * The part of the retry that names other tickets' own folders, or null when the plans of `misses` claim none.
 * @param misses what each ticket's plan claims that it should not
 */
function otherFoldersAsk(misses: readonly ClaimsMiss[]): string | null {
  const lines = misses.filter(({ others }) => others.length > 0).map(({ key, planDir, others }) => `${key} (plan in ${planDir}): ${others.map(otherFolderAsk).join(" ")}`);
  return lines.length === 0 ? null : `the plan claims another ticket's own folder:\n${lines.join("\n")}`;
}

/**
 * The words for one other ticket's `folder` a plan claims, of the key `ticket`.
 * @param other a folder of another ticket that a plan claims
 * @param other.folder the folder
 * @param other.ticket the key of the ticket whose folder it is
 */
const otherFolderAsk = ({ folder, ticket }: OtherTicketFolder): string =>
  `${quote(folder)} is ${ticket}'s own folder, so this claim holds nothing. Remove it from \`## Paths\` and the step sections, or claim a folder of this ticket's own instead.`;
