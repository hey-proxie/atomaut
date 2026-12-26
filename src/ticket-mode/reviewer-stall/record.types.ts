/**
 * One head's record. `output` is the digest the reviewer last showed and `outputAt` when it first showed it; `errorAt` the first look of an unbroken run of looks showing a provider error, `error` the last such line.
 * `rebase` marks that the next look is the new baseline, since the board's own message is in the pane. `stalledAt` is when a stall not yet recovered began. `continuedAt` is when each continue was sent, or refused,
 * `replacedAt` when the reviewer was replaced, once per head, and `failed` why the head is not recovered. `fallback` is set for a head a person restarted while it was stalled.
 */
export type StallRecord = Readonly<{
  output?: string; outputAt?: number; errorAt?: number; error?: string; rebase?: true; stalledAt?: number;
  continuedAt?: readonly number[]; replacedAt?: number; failed?: string; fallback?: true;
}>;

export type StallRecords = Readonly<Record<string, StallRecord>>;
