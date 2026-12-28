/** Test support: what the two `search-ignore` test files share. */
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

/** A host: worktrees under `<directory>/wt`, and two clones in `<directory>/repos`. */
export function layout() {
  const directory = temporaryDirectory("search-ignore-");
  return { directory, settings: { worktreeRoot: join(directory, "wt"), clones: { a: join(directory, "repos", "a"), b: join(directory, "repos", "b") } } };
}
