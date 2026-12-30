import type { Finding } from "../agents/codex-drift.types.ts";

/** The options of the drift findings: the unit, the config and its note, the feature defaults, the declared features, and the two versions. */
export type DriftFindingsOptions = { unit: string; config: string; configNote: string; configFinding: Finding | null; client: Map<string, boolean> | Finding; daemon: Map<string, boolean> | Finding; declared: Set<string>; cliVersion: string; appServerVersion: string };

/** The options of whether the disagreement finding is owed: the versions skew, the config's finding, and the undeclared features. */
export type DisagreementOwedOptions = { skew: boolean, configFinding: Finding | null, undeclared: { flag: string }[] };

/** A feature whose default differs between the builds and that the config does not declare. */
export type UndeclaredDefault = { flag: string, client: boolean, daemon: boolean };

/** The options of the disagreement finding: what it names, and what the versions and the config say. */
export type DisagreementOptions = { unit: string; config: string; configNote: string; skew: boolean; cliVersion: string; appServerVersion: string; undeclared: UndeclaredDefault[]; configReadable: boolean };

/** The options of the parts of the disagreement finding. */
export type DisagreementPartsOptions = { skew: boolean; cliVersion: string; appServerVersion: string; configNote: string; undeclared: UndeclaredDefault[]; configReadable: boolean };

/** The options of the remedy: the config's path, and the lines to add to it. */
export type RemedyOptions = { config: string; lines: string[] };
