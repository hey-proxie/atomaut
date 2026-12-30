import { type Dispatch, type SetStateAction } from "react";

import type { ActionInputs } from "../runs/actions/use-run-actions.types.ts";
import type { RunEntry } from "../runs/index.types.ts";
import type { TerminalLook } from "../tickets/terminal.types.ts";
/** What a press of Talk to it does, and what it last said. */
export type Talk = Readonly<{
  /** True while the request is out: the header's buttons wait for the answer. */
  busy: boolean;
  /** What to do about herdr not opening, or the server's sentence for a refused press; null when there is nothing to say. */
  problem: string | null;
  clear: () => void;
  press: (entry: RunEntry) => void;
}>;

export type TalkPress = ActionInputs & Readonly<{ entry: RunEntry; setBusy: Dispatch<SetStateAction<boolean>>; setProblem: Dispatch<SetStateAction<string | null>> }>;

/** Whether the Talk to it press opened a tab, and the tab it opened, if any. */
export type TalkOpening = Readonly<{ opens: boolean; tab: Window | null }>;

/** Reads what the terminal of a run shows now. */
export type TerminalLookReader = () => Promise<TerminalLook>;

/** Ends a press once the terminal has been looked at. */
export type Finish = () => void;
