import type { readFileSync } from "node:fs";

import type { HostConfig } from "../host/host-config.types.ts";

/**
 * `login` is null when the account is UNKNOWN. "Confirmed false" and "could not determine" must never share a value, so `source` always names why.
 */
export type DeclaredAccount = { login: string | null, source: string };

/** The inputs of `declaredGhAccount`: the variables the wrapper reads, the host declaration, and the reader of `hosts.yml`, each optional. */
export type GhIdentityDependencies = {
  env?: Record<string, string | undefined>; host?: HostConfigOf;
  read?: typeof readFileSync;
};

/** The host declaration `declaredGhAccount` reads the account's route from. */
export type HostConfigOf = HostConfig;

/** The host declaration, or why it could not be read: the declaration to route by, or the UNKNOWN answer that names the failure. */
export type HostRead = { host: HostConfigOf } | { unknown: DeclaredAccount };
