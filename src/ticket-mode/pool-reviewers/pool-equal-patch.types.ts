import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { Carried } from "../reviewer-port/reviewer-memory-file.types.ts";

/**
 * What a pool remembers while it runs, by `url@head`: the heads the code host said have no approval at an equal patch (a head's patch never changes, so that answer holds), when a read last could not answer (asked again only after
 * {@link UNREAD_ASK_AGAIN_MS}), and when the arm bot last refused an ask.
 */
export type Asked = { none: Set<string>; unreadAt: Map<string, number>; refusedAt: Map<string, number> };

/** A look at a head, and the way to remember it. */
export type CarryRequest = { state: ReviewState; remember: () => void };

/** What dropStaleCarry works on. */
export type StaleCarry = { carried: Map<string, Carried>; url: string; key: string; held: Carried; state: ReviewState; remember: () => void };

/** A pull request and a look at its head, and the way to remember it. */
export type CarryAsk = { url: string; state: ReviewState; remember: () => void };

/** A carried approval for a head that is being armed. */
export type ArmedCarry = { url: string; head: string; carried: Carried };

/** A carried approval recorded for a head that is being armed. */
export type ArmRecord = { url: string; head: string; key: string; carried: Carried };

/** A pull request and the head it is read at. */
export type UrlHeadKey = { url: string; head: string; key: string };

/** An action a test awaits. */
export type AsyncAct = () => Promise<unknown>;


/** The code host's read of an approval at an equal patch. */
export type EqualPatchRead = NonNullable<PoolContext["codeHost"]["readEqualPatchApproval"]>;

/** The pull request and head an approval is read for. */
export type PatchHead = Readonly<{ url: string; head: string }>;
