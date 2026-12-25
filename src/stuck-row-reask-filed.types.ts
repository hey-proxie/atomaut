/** A row the fake code host answers a search with: its number, title, state and close time. */
export type Hit = { number: number; title: string; state: "OPEN" | "CLOSED"; closedAt: string | null };

/** The option that makes the fake code host refuse the filing, with the reason it gives. */
export type RefuseOption = { refuse?: string; };

/** A comment the stuck-row check posts on a row: the row's number and the body. */
export type Post = { row: number; body: string; };
