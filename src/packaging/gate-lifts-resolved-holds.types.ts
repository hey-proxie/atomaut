/** A fact about a referenced item: its state, its labels, and when it resolved and last changed. */
export type Fact = { state: "open" | "closed" | "merged"; labels: string[]; resolvedAt: number | null; changedAt: number | null; };

/** The options of the gate's lift in the test: which kind of item it reads, and whether the release answers ok. */
export type LiftOptions = { kind?: "pr" | "row"; ok?: boolean; };

/** A held pull request as the fake `gh` holds it: its labels, and whether auto-merge is armed. */
export type HeldPr = { labels: string[]; armed: boolean; };

/** The fake release world: the `gh` calls made so far, and each pull request's state. */
export type ReleaseState = { calls: string[]; prs: Record<string, HeldPr>; };

/** A stale wait the gate must NOT lift: its case name, the item it reads, the referenced facts and the kind of item. */
export type NegativeCase = { name: string; raw: Record<string, unknown>; facts: Record<string, Fact>; kind?: "pr" | "row"; };

/** The release that lifts a hold for a pull request number and a session, answering whether it did. */
export type HoldRelease = (pullNumber: number, session: string) => boolean;

/** An order the tick gives a session: the subject it is about, and the cause. */
export type TickOrder = { session: string; subject: string; cause: string; };
