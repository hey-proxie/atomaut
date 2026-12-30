import type { Repair } from "../plugins/manifest.ts";

/** The fields of `host-units/`'s `Finding` this check sets, declared here so the leaf names no module that resolves a project. */
export type Finding = { unit: string, problem: string, detail: string, manualFix?: boolean, hostProgram?: boolean, repair?: Repair };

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

/** The reads a test answers the drift check with: the daemon's version, the CLI's and the daemon's features, and the config. */
export type ReadAnswers = { version?: string | Error, cli?: string | Error, daemon?: string | Error, config?: string | Error };

/** A remedy the drift check's test looks for: its name, the pattern its line must match, and the note it carries. */
export type RemedyCheck = { name: string; pattern: RegExp; message?: string };
