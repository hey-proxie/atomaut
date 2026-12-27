import type { FileRun } from "./judge.types.ts";
import type { Listings } from "./leftovers.types.ts";

/** What a group's run needs. */
export interface GroupRun {
  files: readonly string[];
  runFile: (file: string) => FileRun;
  readListings: () => Listings;
  say: (line: string) => void;
}
