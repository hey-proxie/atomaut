/** What a case reads of the host: the stub's head, and a plain cached read of the same question `pr:open` asks. */
export type FreshHeadHost = {
  push: (oid: string) => void;
  /** What the code host printed of `gh`'s stderr. */
  logged: string[];
  cachedPrHead: () => { ref: string; oid: string } | null;
  cachedPullState: () => string | null; cachedBranchHead: () => string | null;
};
