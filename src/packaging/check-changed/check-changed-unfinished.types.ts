import type { Said } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

/** How a stage ended and what it wrote. */
export type StageSaid = { status: number; said: string };

/** A stand-in for rstest: what it says when it is started with `environment`. */
export type StageRstest = (environment: NodeJS.ProcessEnv) => Said;
