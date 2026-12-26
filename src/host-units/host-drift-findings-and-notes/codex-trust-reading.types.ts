import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";

/** Reads the text of the Codex config file at a path. */
export type CodexConfigReader = (path: string) => string;

/** The options of `codexTrustDrift`: the host to check, and the reader of the Codex config, for tests. */
export type CodexTrustDependencies = { host?: HostConfig; readCodexConfig?: CodexConfigReader; };

/** What the Codex config says about the clones: the paths it trusts, and why it could not be read, if it could not. */
export type CodexTrustReading = { trusted: Set<string>; unknown: string | null };

/** One clone that the host declares, with the config it is checked against. */
export type UntrustedCloneInput = { key: string; clone: string; config: string; unknown: string | null; };
