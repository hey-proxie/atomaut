import type { AppIdentity } from "../../../host/host-config.ts";

/** The clock and the mint script of a token check, both with defaults. */
export type TokenOptions = { now?: number; script?: string; };

/** The token cache to refresh, with the app it is minted for, the time and the mint script. */
export type TokenRefreshRequest = { dir: string; app: AppIdentity; now: number; script: string; };

/** The token cache a mint writes into, with the app it is minted for and the mint script. */
export type TokenMintRequest = { dir: string; app: AppIdentity; script: string; };

/** A scratch directory a mint writes its token into, with the cache it is renamed into. */
export type TokenScratchRequest = { dir: string; app: AppIdentity; script: string; scratch: string; };
