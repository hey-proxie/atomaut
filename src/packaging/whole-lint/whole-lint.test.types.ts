import type { Granted } from "../../suite-slots/leased-start.types.ts";

/** One run of a lint script: its arguments, what is in the caller's environment, the bytes its command may use, and what the host's board answers. */
export type Case = Readonly<{ words?: readonly string[]; extra?: NodeJS.ProcessEnv; limit?: number; cgroup?: string; granted?: Granted; said?: string[]; hasNoBoard?: boolean }>;

/** What one run of a script did: what it asked the budget for, what it ran ESLint with, and its status. */
export type Seen = { asked: (readonly string[])[]; arguments_: string[] | null; environment: NodeJS.ProcessEnv | undefined; status: number };

/** The scripts of `package.json`. */
export type Manifest = { scripts: Record<string, string> };
