/**
 * module: what an update test builds its releases in: git, `tar` and `curl` as the adapters run them, and the remote repository that cuts releases.
 * Two worlds are behind it: `release-world-real.ts` starts the programs, for the end-to-end tests, and `release-world-memory.ts` starts none, for every other test.
 * `release-world.e2e.test.ts` runs one list of cases against both, so the stand-in cannot drift from the programs.
 */
import type { Exec } from "../tool-copy/tool-install.types.ts";
import type { ReleaseServer } from "../fixtures/release-server.ts";

export type ReleaseWorld = Readonly<{
  /** Runs `git`, `tar` and `curl`, with the arguments the adapters send. */
  exec: Exec;
  /** git in the directory `dir`, as `gitIn(dir)` of `lib/tool-version.ts` answers it. */
  gitIn: (dir: string) => (args: string[]) => string;
  /** Make the folder `work` a repository on `main`. */
  init: (work: string) => void;
  /** Commit everything in `work` with `message`. */
  commit: (work: string, message: string) => void;
  /** Tag the last commit of `work` as `name`. */
  tag: (work: string, name: string) => void;
  /** Clone the repository `work` into `dir`. */
  clone: (work: string, dir: string) => void;
  /** Serve `<root>/<tag>/<file>` as GitHub serves release assets. */
  serve: (root: string) => Promise<ReleaseServer>;
  /** Attach the UI build at `dist` to the release `tag` served from `root`. */
  publish: (root: string, tag: string, dist: string) => { tarball: string; checksum: string };
}>;
