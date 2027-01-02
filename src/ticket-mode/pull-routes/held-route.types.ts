/** One pull request the board holds now (HEY-679): its address, its ticket, since when (ms), and what it waits for. */
export type HeldPullAnswer = Readonly<{ url: string; key: string; since: number; waits: string }>;

/** What `GET /api/pulls/held` answers. */
export type HeldPullsRead = Readonly<{ pulls: readonly HeldPullAnswer[] }>;
