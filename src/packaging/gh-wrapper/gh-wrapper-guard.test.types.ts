import type { parseHostConfig } from "../../host/host-config.ts";
import type { startupGhWrapper } from "../../host-units/gh-wrapper-and-notes/wrapper-start-up.ts";

/** What a mint probe is given, and what it answers: the script, the role and the environment it is run with. */
export type MintRun = (script: string, role: string, environment: Record<string, string>) => { status: number | null; stdout: string; stderr: string };

/** The host declaration as the host config parser reads it. */
export type Host = ReturnType<typeof parseHostConfig>;

/** A `startupGhWrapper` request, which may also be given the stand-in minter. */
export type StartupRequest = Parameters<typeof startupGhWrapper>[0] & { run?: MintRun };

/** A `mintFailure` probe: the host declaration and the stand-in minter. */
export type MintFailureRequest = { host: Host; run: MintRun };

/** A real bin directory case: the host, the wrapper's text, the real target and the folder that stands in for $HOME. */
export type RealBinCase = { host: Host; text: string; realTarget: string; root: string };

/** One mint the wrapper asked for: the minter's script, the role it minted and the environment it ran with. */
export type MintCall = { script: string; role: string; env: Record<string, string> };
