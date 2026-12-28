import type { readFileSync } from "node:fs";

import type { HostConfig } from "../host/host-config.ts";

/** Where a keyed repository's clone lives, or why it cannot be said. */
export type CloneAnswer = { clone: string } | { refusal: string };

/** The options of {@link cloneOfKey}: the host file, how it is read, and the repositories the project declares. */
export type CloneOfKeyOptions = { path?: string; read?: typeof readFileSync; declared?: () => readonly { key: string; repo: string; }[]; };

/** The host declaration as it was read, or the refusal naming what is wrong with the host file. */
export type HostDeclarationRead = { host: Readonly<HostConfig>; } | { refusal: string; };
