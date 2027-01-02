// @ts-check
/**
 * The `repo-held` items of `needs_attention` (HEY-188): one for each repository the board holds, with the queued runs it holds.
 *
 * A HELD REPOSITORY STOPS EVERY QUEUED RUN OF IT, AND NOTHING SAID SO. On 2026-12-18 `atomaut` was held for a push refusal at 11:25; HEY-186 sat "queued (blocked)" with no blocker for 3 h 9 min until the stall timeout listed it, and the hold itself never appeared.
 * The hold is on the queue read (`/api/queue`'s `repoHolds`), so the item is worked out from the same read as every other, and shows on the first read after the hold is recorded. A queued run's own `repoHold` names the repository that holds it.
 */
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { SETTLED } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { heldName, holdWords, reposOfEntry } from "../../ticket-mode/repo-holds/holds.ts";
import type { QueueRead } from "../board/board-reads.types.ts";
import type { AttentionItem } from "../needs-attention.types.ts";
import type { Hold } from "./repository-held.types.ts";

/** Whether the run `entry`, its ticket not ended, works in `repository`. PURE. */
const isWorkingIn = (entry: ViewEntry, repository: string): boolean => !SETTLED.has(entry.trackerState ?? "") && reposOfEntry({ ...entry, repos: entry.repos ?? [] }).includes(repository);

/**
 * Whether nothing waits on an archived repository (HEY-705), so no person is asked about it: no pull request is open in it and no run on the board whose ticket has not ended works there. PURE.
 * @param repository the held key
 * @param hold why it is held
 * @param entries the runs on the board
 */
const isQuiet = (repository: string, hold: Hold, entries: readonly ViewEntry[]): boolean =>
  hold.archived?.openPulls === 0 && entries.every((entry) => !isWorkingIn(entry, repository));

/**
 * What a person does about a hold: a `push` hold clears by itself when its ticket is Done or its pull request merges, a `transfer` hold when the origin is right, an `access` hold when the code host says the board can push. PURE.
 * @param repository the held repository's clone key
 * @param hold why it is held
 */
const actOf = (repository: string, hold: Hold): string => {
  if (hold.archived !== undefined) return `unarchive ${heldName(repository, hold)}, or cancel its tickets or plan them again without it${repository.includes("/") ? "" : `, or take ${repository} out of clones in the host file`}`;
  if (hold.kind === "access") return `the board moves its queued tickets to the board whose connection lists ${heldName(repository, hold)} in connections.json; with none listed, add it there or file them on that board by hand. The board asks again within the hour and releases the hold once it can push`;
  return hold.kind === "push"
    ? `release_repo(repo: "${repository}", confirm: true) once a push from this host works; it also clears by itself when ${hold.by ?? "the ticket that set it"} is Done or its pull request merges`
    : `point the clone's origin at ${hold.movedTo ?? "the new owner"}, or move_ticket each held run; release_repo(repo: "${repository}", confirm: true) once the origin is right`;
};

/**
 * One `repo-held` item for each repository `queue` holds, whatever the hold's kind, but an archived one nothing waits on (HEY-705): the hold's sentence and the queued runs it holds, the oldest hold first. PURE.
 * @param queue the queue read, with the board's holds and each queued run's own
 */
export function repositoryHeldItems(queue: Pick<QueueRead, "entries" | "repoHolds">): AttentionItem[] {
  const listed = Object.entries(queue.repoHolds ?? {}).filter(([repository, hold]) => !isQuiet(repository, hold, queue.entries));
  return listed.map(([repository, hold]) => {
    const held = queue.entries.filter((entry) => entry.phase === "queued" && entry.repoHold?.repo === repository).map((entry) => entry.ticket.key);
    const holding = waitingWords(held, hold.archived?.openPulls);
    return { kind: "repo-held" as const, key: null, target: repository, since: hold.since, reason: `${holdWords(repository, hold)}; ${holding}`, act: actOf(repository, hold) };
  });
}

/**
 * What the item says waits on the hold: the queued runs it holds, and an archived repository's open pull requests. PURE.
 * @param held the keys of the queued runs it holds
 * @param openPulls the pull requests open in the repository, when it is archived
 */
function waitingWords(held: readonly string[], openPulls = 0): string {
  const runs = held.length === 0 ? "it holds no queued run yet" : `it holds ${held.length} queued run${held.length === 1 ? "" : "s"}: ${held.join(", ")}`;
  return openPulls === 0 ? runs : `${runs}; ${openPulls} pull request${openPulls === 1 ? " is" : "s are"} open in it`;
}
