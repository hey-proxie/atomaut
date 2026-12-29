import type { StackSettle } from "../../contracts/code-host/merge-queue.types.ts";

/**
 * What the fake holds of the stacked pull requests each repository settled (contract 4.11, HEY-23), and what a test sets: the settles by `owner/name`. A repository the fake was given none for cannot be asked about, and is null. `asked` lists
 * each read, with the time it was asked from, in order. `refusal` is why a read throws, or null.
 */
export type FakeStackSettles = { settles: Map<string, readonly StackSettle[]>; asked: { repository: string; since: number }[]; refusal: string | null };
