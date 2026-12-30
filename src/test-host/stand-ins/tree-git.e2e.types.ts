import type { Git } from "../test-host/test-host-project-tree.types.ts";

/** A plain folder, a checkout with a folder inside it, a committed file and a committed link, and a repository with no commit. */
export type World = { git?: Git; plain: string; checkout: string; unborn: string };

/** Makes a world: the git and the folders one case runs in. */
export type WorldMaker = () => World;
