/**
 * Types of `herdr-restart-scratch.ts` and its consumers: the seams the restart check takes, and the scratch herdr it runs.
 * @module
 */
import type { Exposure } from "../../plugins/contracts/exposure.types.ts";
import type { ExecAsync } from "../../ticket-mode/pool/pool-herdr.types.ts";

/** What a caller hands the check. A test replaces the programs (`systemd-run`, `systemctl`, `herdr`, `tailscale`), the environment, the waits and the read of `/proc`; aborting `stopped` ends the check. */
export type RestartCheckSeams = Readonly<{
  exec?: ExecAsync;
  env?: NodeJS.ProcessEnv;
  wait?: (ms: number) => Promise<void>;
  readEnviron?: (pid: number) => string;
  stopped?: AbortSignal;
  /** The host's exposure, of which only `ports()` is asked. Without it the command reads the host's own, as `hostExposure` resolves it. */
  exposure?: () => Promise<Pick<Exposure, "ports">>;
}>;

/** The scratch herdr of one run of the command: where it lives, what it is called, and how its programs are run. */
export type Scratch = Readonly<{
  tmp: string;
  session: string;
  unit: string;
  herdrPath: string;
  standIn: string;
  env: Readonly<Record<string, string>>;
  withoutEnv: readonly string[];
  exec: ExecAsync;
  wait: (ms: number) => Promise<void>;
  readEnviron: RestartCheckSeams["readEnviron"];
  /** Fails the check once it was asked to end. */
  halt: () => void;
}>;

/** A look at whether something is ready, which may answer now or after a wait. */
export type ReadyCheck = () => Promise<boolean> | boolean;
