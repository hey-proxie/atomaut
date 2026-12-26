import type { readAgents } from "../../agents/herdr-agents.ts";
import type { RebootHost } from "./reboot-drain.types.ts";

export type ReadBackDependencies = { run: (argv: string[]) => string, host: () => RebootHost, uname: () => string, agents: () => ReturnType<typeof readAgents>, seats: () => string[], proc: (name: string) => string, tracePages: () => Promise<string> };

/** A read that returns its text, or throws when it cannot be read. */
export type Reading = () => string;
/** Runs a command and returns what it printed. */
export type RunCommand = (argv: string[]) => string;
/** What a failed command carries: what it printed before it failed. */
export type CommandFailure = { stdout?: unknown };
