/** A message the asks module sent for one ask, with the first line it showed. */
export type Message = { ref: string; firstLine: string };

/** `rowLess` is the reason a kind with no row declared (a stall's, on a ledger from before that kind was retired), `null` for an ask that belongs to a row. */
export type Ask = {
  askId: string; key: string; row: string | null; rowLess: string | null; state: "open" | "resolved"; outcome: string | null;
  /** In the order sent: the first is the ask's own, the rest are changed briefs. Empty for an ask told only by a digest. */
  messages: Message[]; openedAt: number;
};

/** The asks folded from the ledger: the open and resolved asks, the episode count of each key, and the pinned list. */
export type AsksState = {
  /** The CURRENT episode of each key: a resolved one stays until the key asks again. */
  asks: Map<string, Ask>;
  /** How many episodes each key has opened, so a new one is numbered without reading the lines again. */
  episodes: Map<string, number>;
  list: { messageRef: string | null; pinnedRef: string | null; fingerprint: string | null };
};

/** What a key's kind says its audience is: what a line written before `audience` existed is classified by. */
export type AudienceOf = (key: string) => string | undefined;

/** What a line of the pinned list changes on it: all of it, or the one field the line says. */
export type ListChange = AsksState["list"] | Pick<AsksState["list"], "fingerprint"> | Pick<AsksState["list"], "pinnedRef"> | Record<string, never>;
