import type { Asker, Finding } from "../agents/codex-drift.types.ts";

/** The fields of a daemon's version report the check reads. */
export type DaemonFacts = { status?: unknown, cliVersion?: unknown, appServerVersion?: unknown, managedCodexPath?: unknown };

/** The versions a running daemon reports, and the path of its managed build. */
export type DaemonVersions = { cliVersion: string; appServerVersion: string; managedCodexPath: unknown; };

/** A daemon's version report as read: its versions, or the findings that say why it could not be read. */
export type RunningReading = { versions: DaemonVersions } | { findings: Finding[] };

/** The options of reading a daemon's versions: what `version` read, the reader, and the unit's name. */
export type RunningVersionsOptions = { version: { text: string } | { failure: string; }; asked: Asker; unit: string; };

/** A daemon's version report, parsed. */
export type ParsedVersionReport = { parsed: DaemonFacts };

/** Says why the daemon is not running, as the findings that name it. */
export type NotRunning = (why: string) => Finding[];

/** The options of the finding that the daemon is not running. */
export type NotRunningOptions = { unit: string; asked: Asker; why: string; };

/** The options of reading the daemon's versions: the host's home, and the reader the check asks with. */
export type DaemonVersionsOfOptions = { home: string; asked: Asker };
