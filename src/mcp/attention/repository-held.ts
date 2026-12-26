// @ts-check
/**
 * The `repo-held` items of `needs_attention` (HEY-188): one for each repository the board holds, with the queued runs it holds.
 *
 * A HELD REPOSITORY STOPS EVERY QUEUED RUN OF IT, AND NOTHING SAID SO. On 2026-12-18 `atomaut` was held for a push refusal at 11:25; HEY-186 sat "queued (blocked)" with no blocker for 3 h 9 min until the stall timeout listed it, and the hold itself never appeared.
 * The hold is on the queue read (`/api/queue`'s `repoHolds`), so the item is worked out from the same read as every other, and shows on the first read after the hold is recorded. A queued run's own `repoHold` names the repository that holds it.
 */
import { heldName, holdWords } from "../../ticket-mode/repo-holds/holds.ts";
import type { AttentionItem } from "../needs-attention.types.ts";
import type { QueueRead } from "../board/board-reads.types.ts";

/**
 * What a person does about a hold: a `push` hold clears by itself when its ticket is Done or its pull request merges, a `transfer` hold when the origin is right, an `access` hold when the code host says the board can push. PURE.
 * @param repository the held repository's clone key
 * @param hold why it is held
 */
const actOf = (repository: string, hold: NonNullable<QueueRead["repoHolds"]>[string]): string => {
  if (hold.kind === "access") return `the board moves its queued tickets to the board whose connection lists ${heldName(repository, hold)} in connections.json; with none listed, add it there or file them on that board by hand. The board asks again within the hour and releases the hold once it can push`;
  return hold.kind === "push"
    ? `release_repo(repo: "${repository}", confirm: true) once a push from this host works; it also clears by itself when ${hold.by ?? "the ticket that set it"} is Done or its pull request merges`
    : `point the clone's origin at ${hold.movedTo ?? "the new owner"}, or move_ticket each held run; release_repo(repo: "${repository}", confirm: true) once the origin is right`;
};

/**
 * One `repo-held` item for each repository `queue` holds, whatever the hold's kind: the hold's sentence and the queued runs it holds, the oldest hold first. PURE.
 * @param queue the queue read, with the board's holds and each queued run's own
 */
export function repositoryHeldItems(queue: Pick<QueueRead, "entries" | "repoHolds">): AttentionItem[] {
  return Object.entries(queue.repoHolds ?? {}).map(([repository, hold]) => {
    const held = queue.entries.filter((entry) => entry.phase === "queued" && entry.repoHold?.repo === repository).map((entry) => entry.ticket.key);
    const holding = held.length === 0 ? "it holds no queued run yet" : `it holds ${held.length} queued run${held.length === 1 ? "" : "s"}: ${held.join(", ")}`;
    return { kind: "repo-held" as const, key: null, target: repository, since: hold.since, reason: `${holdWords(repository, hold)}; ${holding}`, act: actOf(repository, hold) };
  });
}
