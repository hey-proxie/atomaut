import type { NewStateType } from "../../src/plugins/contracts/tracker.types.ts";
import type { TrackerSetup } from "../../src/plugins/contracts/tracker.types.ts";
import type { PluginRepairs } from "../../src/plugins/manifest.types.ts";

/**
 * What the tracker's rows ask of it (HEY-8): the team a ticket with no parent is filed in, what its setup reads and creates, and a ticket by key (null when there is none). Linear's, or a test's tracker.
 */
export type TrackerPreflight = Readonly<{
  filingTeam: () => Promise<string>;
  setup: TrackerSetup;
  readTicket: (key: string) => Promise<unknown>;
}>;

/** A state a setting names, with the type it is made with when the team lacks it. */
export type WantedState = Readonly<{ name: string; type: NewStateType }>;

/** What a repair is made with: the repairs, where this run has them, and the tracker's setup. */
export type Making = Readonly<{ repairs: PluginRepairs | undefined; setup: TrackerSetup }>;

/** The team a ticket with no parent is filed in, and the labels it can give one: one name per label, so a name the team and the workspace both hold is there twice. */
export type FilingLabels = Readonly<{ team: string; labels: readonly string[] }>;

/** An error that may carry a `code`, such as the ENOENT of a file that is not there. */
export type CodedError = { code?: unknown };

/** The text of a calls count, as the board's file reader gave it. */
export type CallsText = { text: string };

/** The calls count's file, and the repairs this run has for it. */
export type CallsFile = Readonly<{ path: string; repairs: PluginRepairs | undefined }>;

/** The states a team is wanted to have, and the states it holds. */
export type StatesJudgment = Readonly<{ team: string; held: readonly string[]; wanted: readonly WantedState[] }>;

/** The repairs a repair runs with, and the tracker's setup it makes things through. */
export type RepairedSetup = Readonly<{ repairs: PluginRepairs; setup: TrackerSetup }>;

/** What a repair creates in the tracker, and what it does after, as words for the person who reads the repair. */
export type CreationWords = Readonly<{ creates: string; andThen?: string }>;

/** The work a repair does in the tracker, which resolves to the words of what it did. */
export type RepairWork = () => Promise<string>;

/** The tracker a row is read through, and the repairs it is made with. */
export type EpicSeams = Readonly<{ tracker: TrackerPreflight; making: Making }>;

/** The tracker an epic row is repaired through, with the repairs and setup that make the epic. */
export type EpicRepairSeams = Readonly<{ tracker: TrackerPreflight; repairs: PluginRepairs; setup: TrackerSetup }>;

/** The epic of a team, as the tracker has it: its key, and the words for whether it was found or made. */
export type EpicOutcome = Readonly<{ key: string; did: string }>;

/** The part of the host file that holds the dependency epic setting. */
export type HostEpicSetting = { dependencyEpic?: unknown };

/** The part of the host file that holds the tracker block under its tickets. */
export type HostTickets = { providers?: { tracker?: unknown } };

/** The part of a tracker block that names its provider. */
export type TrackerBlockShape = { provider?: unknown };
