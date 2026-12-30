import type { OutPath } from "../board-view/file-holds/file-release.types.ts";
import type { AskAnswer } from "../session-asks/session-answers.types.ts";
import type { Woke } from "./index.types.ts";
import type { Verdict } from "./wait-verdict.types.ts";

/** What a wake of a declared or undeclared wait is told: its bound in ms since the epoch, and the session's answers the worker has not been told. */
export type WakeBound = Readonly<{ deadline: number; answers?: readonly AskAnswer[]; held?: readonly OutPath[] }>;

/** What the one line for a declared wait is built from: the wake, the latest reading, the bound as an ISO time and the sentences of the other answers. */
export type DeclaredWakeParts = Readonly<{ woke: Woke; verdict: Verdict; deadline: string; also: string }>;
