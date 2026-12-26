import type { Repair } from "../plugins/manifest.ts";

/** The fields of `host-units.ts`'s `Finding` this check sets, declared here so the leaf names no module that resolves a project. */
export type Finding = { unit: string, problem: string, detail: string, manualFix?: boolean, hostProgram?: boolean, repair?: Repair };

/** The fields of a daemon's version report the check reads. */
export type DaemonFacts = { status?: unknown, cliVersion?: unknown, appServerVersion?: unknown, managedCodexPath?: unknown };

/** The fields a failed read may carry: an errno code, a message, and what the program wrote to its standard error. */
export type CauseFields = { code?: unknown, message?: string, stderr?: unknown };

/** Runs a program with its arguments and returns its standard output, throwing as `execFileSync` does. */
export type ProgramReader = (program: string, commandArguments: string[]) => string;

/** Reads the text of the file at a path. */
export type ConfigReader = (path: string) => string;

/** The options of the drift check: the host's home, and the readers of programs and of the Codex config. */
export type CodexDriftOptions = { home: string; run?: ProgramReader; readCodexConfig?: ConfigReader; };

/** The reader the check asks programs with: its answer for a program and its arguments. */
export type Asker = (program: string, commandArguments: string[]) => AskerAnswer;

/** What an asked program answered: its text, that it is absent, or that it failed. */
export type AskerAnswer = { text: string } | { absent: true } | { failure: string };

/** What one candidate program's read gave: its text or its failure, or `null` when the program is not there. */
export type AskOnceAnswer = { text: string } | { failure: string } | null;

/** The options of one read: the candidate program, its arguments, and the program reader. */
export type AskOnceOptions = { candidate: string; args: string[]; run: ProgramReader };

/** The feature defaults of the CLI and of the daemon, or the finding that says one could not be read. */
export type FeatureDefaultsPair = { client: Map<string, boolean> | Finding; daemon: Map<string, boolean> | Finding; };

/** The options of reading the feature defaults of the two builds. */
export type FeatureDefaultsOfBuildsOptions = { asked: Asker; home: string; managedCodexPath: unknown; };

/** One feature whose default differs between the CLI and the daemon. */
export type DifferingDefault = { flag: string; client: boolean; daemon: boolean; };

/** The options of noting the differing feature defaults. */
export type NoteDifferingOptions = { client: Map<string, boolean>; daemon: Map<string, boolean>; differing: DifferingDefault[] };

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

/** The config's declared features, with the note and the finding of a missing or unreadable config. */
export type DeclaredFeatures = { declared: Set<string>, configNote: string, configFinding: Finding | null };

/** What reading the declared features gave: the features, or the cause of the read's failure. */
export type DeclaredReading = { declared: Set<string> } | { cause: unknown };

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

/** A boolean setting read from a line of `codex features list`: its name and its value. */
export type BooleanSetting = { name: string, value: boolean };

/** The reads a test answers the drift check with: the daemon's version, the CLI's and the daemon's features, and the config. */
export type ReadAnswers = { version?: string | Error, cli?: string | Error, daemon?: string | Error, config?: string | Error };

/** A remedy the drift check's test looks for: its name, the pattern its line must match, and the note it carries. */
export type RemedyCheck = { name: string; pattern: RegExp; message?: string };

/** The options of reading the daemon's versions: the host's home, and the reader the check asks with. */
export type DaemonVersionsOfOptions = { home: string; asked: Asker };
