import type * as programFrontModule from "./program-front.ts";

/** The module of the program stand (`program-front.ts`), as the setup file loads it with Node's own `require`. */
export type Front = typeof programFrontModule;
