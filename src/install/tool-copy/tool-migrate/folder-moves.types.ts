import type { MovableFolder } from "../../migration/index.types.ts";

/** What an update that moves nothing holds: the folders, and the home and host file its state entries are read from. */
export type Holding = { folders: readonly MovableFolder[], home: string, hostPath: string };
