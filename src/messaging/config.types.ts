import type { readFileSync } from "node:fs";

import type { DeclaredFolders } from "../lib/state-files/settings-root.types.ts";

/**
 * `{ enabled: false }` carries no provider, path or timezone, so a caller that forgot to check `enabled` has nothing to send through or read.
 */
export type MessagingOff = { enabled: false };

export type MessagingOn = {
  enabled: true; provider: string; tokenFile: string | null; chairmanFile: string | null; announcementsFile: string | null; summary: { at: string; timezone: string } | null; milestones: string | null;
  liveDelivery: readonly string[];
  /** The provider's own keys as the file holds them, for the plugin to read and refuse. */
  plugin: Readonly<Record<string, unknown>>;
};

/** Where the `messaging` key is read: the file a refusal names (`source`) and the dotted path of the key in it (`key`). */
export type Place = Readonly<{ source: string; key: string }>;

/** Where a command reads its messaging: the `root` (blank on a ticket-only host), the host file `hostPath` it was decided against, and whether that host is `ticketOnly`. */
export type MessagingSite = Readonly<{ root: string; hostPath: string; ticketOnly: boolean }>;

/** What {@link parseMessagingConfig} reads the key against: where `home` anchors the secret directory, `root` and `settings` the project's folders, and where the key is. */
export type ParseOptions = Readonly<{
  home?: string;
  /** The file a refusal names. */
  source?: string;
  /** The dotted path of the key in that file, which a refusal names. */
  key?: string;
  root?: string;
  settings?: string;
  /** True for a ticket-only host: there is no project, so no `milestones` file to hold. */
  projectless?: boolean;
}>;

/** What reading the key needs besides the key: where it is read from (`place`), `home`, and the project's folders, or null for a host with no project. */
export type KeyContext = Readonly<{ place: Place; home: string; folders: Readonly<DeclaredFolders> | null }>;

/** The details a refusal carries: the file it names, and the error that caused it. */
export type RefusalOptions = { source?: string; options?: { cause?: unknown } };

/** The options of `hostMessagingConfig`: the root, the host file, and where the home directory is. */
export type HostMessagingOptions = { root: string; hostPath: string; home?: string; };

/** The options of `messagingRootOf`: the working directory, the host file, and how to read it. */
export type MessagingRootOptions = { cwd: string; hostPath: string | undefined; read?: typeof readFileSync; };

/** The options of `messagingSiteOf`: the working directory, the host file, and how to read it. */
export type MessagingSiteOptions = { cwd: string; hostPath: string; read?: typeof readFileSync; };

/** The options of `readMessagingConfig`: the home directory, how to read files, and the environment. */
export type ReadMessagingOptions = { home?: string; read?: typeof readFileSync; env?: Record<string, string | undefined>; };

/** The options of reading a ticket host's messaging: the home directory and how to read files. */
export type ConfigReadOptions = { home?: string; read?: typeof readFileSync; };

/** The option of asking whether a ticket host sets messaging: how to read the host file. */
export type TicketSetsOptions = { read?: typeof readFileSync; };

/** Where a secret is anchored: the home directory and the place the key is read from. */
export type SecretAnchor = Readonly<{ home: string; place: Place }>;

/** What refusing unknown keys needs: the holder, the keys allowed, the place and where it is. */
export type UnknownKeysCheck = Readonly<{ holder: Record<string, unknown>; allowed: Set<string>; place: Place; where: string }>;

/** A summary's configuration: the time it is sent at, and the timezone it is in. */
export type SummaryConfig = { at: string; timezone: string; };
