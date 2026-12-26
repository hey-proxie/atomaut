import type { Restore } from "./board-snapshot/drift-report.types.ts";
import type { Context } from "./bootstrap-copies/copy-check-fixture.ts";
import type { Module } from "./bootstrap-copies/copy-check-fixture.types.ts";
import type { Probes } from "./bootstrap-copies/compare-copies.test.support.types.ts";

/** One refusal case: the toolchain module, the flags it accepts, the command line, and whether the running script counts as the entry point. */
export type RefusalCase = { module: Module; known: string[]; argv: string[]; entryMatches: boolean };

/** The command whose unknown flags the toolchain refuses: the flags it accepts, its command line and its entry point. */
export type RefusalCommand = { known: string[]; argv: string[]; entry: string };

/** A stubbed `process.exit` and `console.error`: the code the exit recorded, and the way to put both back. */
export type StubbedExit = { restore: Restore; exitCode: () => unknown };

/** The probes of one stem, built when the test runs. */
export type ProbeTable = () => Probes;

/** A question put to the toolchain module, and the answer it gives. */
export type ModuleCall = (candidate: Module) => unknown;

/** The PATH a probe scenario is run with, from the fixture's directories. */
export type PathOf = (context: Context) => string;

/** The extra environment a probe scenario is run with, from the fixture's directories. */
export type ExtraEnvironmentOf = (context: Context) => Record<string, string>;

/** What `pnpmCliInvocation` gives: the command arguments it builds. */
export type PnpmInvocation = { args: string[] };

/** What `worktreeResolution` gives for a worktree: the kind of its resolution. */
export type WorktreeResolutionReading = { kind: string };

/** What `suiteStartVerdict` gives: the action the suite takes at its start. */
export type SuiteStartVerdict = { action: string };
