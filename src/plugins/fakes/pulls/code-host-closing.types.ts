import type { ClosedRowPage } from "../../contracts/code-host-rows-closing.types.ts";

/** What a test seeds for this section beyond the world's rows and pull requests. */
export type FakeClosing = {
  /** The headers-and-body text the rate-limit read answers. */
  rateLimitDump: string;
  /** The merge commit of a pull request, by number; absent is a merge GitHub gave none for. */
  mergeShas: Map<number, string>;
  /** When a row was last reopened, by number; absent is a row never reopened. */
  reopenedAt: Map<number, string>;
  /** The epic above a row, by number; absent is a row with no parent. */
  parents: Map<number, number>;
  /** The base branch of a pull request, by number; absent is `main`. */
  baseRefNames: Map<number, string>;
  /** The files of other repositories, by `owner/name:path` (or `owner/name:path@ref` for a file at a commit), as the consumer-declaration check reads them. */
  consumerFiles: Map<string, string>;
  /** The pages of closed rows on the project, in the order they are read (or the error reading one throws); null derives one page from the world's closed rows that are on the board. */
  closedRowPages: (ClosedRowPage | Error)[] | null;
  /** How many pages were read so far, and the cursors they were asked from. */
  pagesRead: (string | null)[];
  /** The rows a close was refused for, by number, and the error each throws. */
  closeRefusals: Map<number, Error>;
  /** The sub-issue edges made, as `[parent, child]`. */
  subIssues: [number, number][];
};
