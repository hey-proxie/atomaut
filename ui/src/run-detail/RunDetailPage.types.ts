import { type ReactNode } from "react";

import type { QueueEntryView, QueueView, RunDetailEntry } from "../api/types.ts";
import type { Poll } from "../api/use-poll.types.ts";
import type { useShell } from "../shell/ShellProvider.tsx";
import type { boardOf } from "./run-detail-model/board.ts";
import type { useRunPresses } from "./RunDetailPage.tsx";
/** The props of the Run detail page: the key of the run it shows. */
export type RunKeyProps = Readonly<{ runKey: string }>;

/** The props of the run entry drawn from the queue: the queue, the run read, its key, and what is drawn when it is gone. */
export type RunEntryOfProps = Readonly<{ data: QueueView; full: Poll<QueueEntryView>; runKey: string; gone: ReactNode }>;

/** The props of the drawn run: its entry, queue, log, after-merge checks and whether those are unreadable. */
export type RunDetailProps = Readonly<{ entry: RunDetailEntry; queue: QueueView; log: QueueEntryView["runLog"]; checks: QueueEntryView["afterMergeChecks"]; unreadable: QueueEntryView["afterMergeUnreadable"] }>;

/** The inputs of the header controls: the shell, the run, its queue, its presses and the clear of them. */
export type HeaderControlsOptions = Readonly<{ shell: Shell; entry: RunDetailEntry; queue: QueueView; presses: RunPresses; clear: () => void }>;

/** The inputs of the publish control: the run, its queue, its presses and the clear of them. */
export type PublishControlOptions = Readonly<{ entry: RunDetailEntry; queue: QueueView; presses: RunPresses; clear: () => void }>;

/** The shell's state the Run detail page reads: what the shell returns. */
export type Shell = ReturnType<typeof useShell>;

/** The presses a run's buttons hold: what its actions, Talk to it and its publish are doing. */
export type RunPresses = ReturnType<typeof useRunPresses>;

/** The board a run is drawn as. */
export type Board = ReturnType<typeof boardOf>;

/** What the parts of a drawn run are given: the shell, the run and its queue, its board and presses, and its log and checks. */
export type RunParts = Readonly<{
  shell: Shell;
  entry: RunDetailEntry;
  queue: QueueView;
  board: Board;
  presses: RunPresses;
  log: QueueEntryView["runLog"];
  checks: QueueEntryView["afterMergeChecks"];
  unreadable: QueueEntryView["afterMergeUnreadable"];
}>;

/** Clears what a run's last press said. */
export type Clear = () => void;

/** Reads the run again. */
export type Refresh = () => void;

