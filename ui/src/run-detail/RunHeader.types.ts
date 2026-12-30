import type { QueueView, RunAction } from "../api/types.ts";
import type { PublishState } from "../runs/actions/publish-model.types.ts";
import type { RunEntry } from "../runs/index.types.ts";
import type { HeaderAction, RunBoard } from "./run-detail-model.types.ts";
import type { FollowClick } from "./use-stale-terminal.types.ts";
/** The props of the breadcrumb: the key of the run it names. */
export type BreadcrumbProps = Readonly<{ runKey: string }>;

/** The props of the run header: the run, its queue, its board, the time, and the header controls. */
export type RunHeaderProps = Readonly<{ entry: RunEntry; queue: QueueView; board: RunBoard; now: number; controls: HeaderControls }>;

/** The held state of the header buttons and the press that runs a verb. */
export type ActionButtonOptions = Readonly<{ held: boolean; onPress: (verb: RunAction) => void }>;

/** The props of the Publish button: its control and whether the header is held. */
export type PublishButtonProps = Readonly<{ control: PublishControl; held: boolean }>;

/** The Publish button of a machine with a publisher: which of its two looks the run gets, and its press. Null on a machine with none, and on a run that gets neither. */
export type PublishControl = Readonly<{ state: PublishState; onPress: () => void }>;

/** What the header's buttons do: press a verb, wait while a request is out, and nothing while the instance cannot be reached. Publish is the page's own button, drawn first; it is not one of the run's verbs. */
export type HeaderControls = Readonly<{
  actions: readonly HeaderAction[]; terminalHref: string | null; followTerminal: FollowClick; busy: boolean; disabled: boolean; onPress: (verb: RunAction) => void; publish: PublishControl | null;
}>;

export type HeadTitleInputs = Readonly<{ entry: RunEntry; queue: QueueView; drawn: RunBoard; timing: string; started: string }>;
