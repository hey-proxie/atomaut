/** The roster of sessions.json: the live sessions, with any family they belong to, and the retired ones. */
export type SessionsFile = {
  live: { name: string; role: string; brief: string | null; family?: { prefix: string; from: number } }[];
  retired: { name: string }[];
};
