import type { GitRunner } from "./index.types.ts";

/** Builds the world a group of cases runs in, and gives the git runner that answers for it. */
export type WorldBuilder = () => GitRunner;
