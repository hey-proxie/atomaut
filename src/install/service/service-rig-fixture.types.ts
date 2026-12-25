import type { RunResult, ServiceDeps as ServiceDependencies } from "../service.ts";

/** A stand-in's answer to one command: its result, given the arguments it was run with. */
export type Answer = (arguments_: string[]) => RunResult;

/** The options of a stand-in machine: the answers by command, and the seams that replace the machine's own. */
export type FixtureOptions = { answers?: Record<string, Answer>; overrides?: Partial<ServiceDependencies> };

/** The options of a stand-in terminal machine: its host file, and the answers by command. */
export type WithTerminalOptions = { host?: Record<string, unknown>; answers?: Record<string, Answer> };
