import type { ReviewerBoard } from "../../../src/plugins/manifest/reviewer.types.ts";
import type { PaneDialog } from "../reviewer-dialog.types.ts";

/** What answering a dialog needs: the board the key is pressed through, the seat's label, the head the reviewer was started for, and the dialog read from its pane. */
export type DialogAnswerOptions = { board: ReviewerBoard; label: string; head: string; seen: PaneDialog };
