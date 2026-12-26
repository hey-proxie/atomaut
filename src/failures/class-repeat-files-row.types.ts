import type { FakeRow } from "../plugins/fakes/code-host-rows.ts";

/** The options of the filer the tests give: the refusal `row-file` makes, and a line it writes before refusing. */
export type FilerOptions = { refuse?: string; notice?: string };

/** The options of one tick of these tests: its closed rows, its ledger, its state directory, its filer and a label refusal. */
export type TickInput = { issues?: Partial<FakeRow>[]; ledger?: string | Error; state: string; fileRow?: (argv: string[]) => string; labelFails?: string };

/** A filing that was refused, with the reason the first line of stderr gives. */
export type RefusedFiling = { refused: string };

/** A command that failed: the exit status it gave. */
export type CommandFailure = { status: number };

/** The options of the fake code host's tracker: the error its label creation refuses with, or empty for none. */
export type TrackerOptions = { labelFails?: string };
