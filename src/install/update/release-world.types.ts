/**
 * Types of `release-world.ts`: the world a test builds its releases in, with git, `tar` and `curl` and the remote that cuts releases.
 */
import type { Exec } from "../tool-copy/tool-install.types.ts";
import type { ReleaseServer } from "../fixtures/release-server.types.ts";
import type { PublishedUiAsset } from "./release-server-memory.types.ts";

/** The world a test builds its releases in: the programs it runs, and the repositories and servers it makes. */
export type ReleaseWorld = Readonly<{
  /** Runs `git`, `tar` and `curl`, with the arguments the adapters send. */
  exec: Exec;
  /** git in the directory `dir`, as `gitIn(dir)` of `lib/versions/tool-version.ts` answers it. */
  gitIn: (directory: string) => (commandArguments: string[]) => string;
  /** Make the folder `work` a repository on `main`. */
  init: (work: string) => void;
  /** Commit everything in `work` with `message`. */
  commit: (work: string, message: string) => void;
  /** Tag the last commit of `work` as `name`. */
  tag: (work: string, name: string) => void;
  /** Clone the repository `work` into `dir`. */
  clone: (work: string, directory: string) => void;
  /** Serve `<root>/<tag>/<file>` as GitHub serves release assets. */
  serve: (root: string) => Promise<ReleaseServer>;
  /** Attach the UI build at `dist` to the release `tag` served from `root`. */
  publish: (root: string, tag: string, distribution: string) => PublishedUiAsset;
}>;

/** One world's folders: the remote, a bare mirror of it and a checkout of it. */
export type Scene = Readonly<{ world: ReleaseWorld; root: string; work: string; mirror: string; tool: string; git: (commandArguments: string[]) => string }>;

/** Makes a world, for the contract to run it. */
export type WorldMaker = () => ReleaseWorld;
