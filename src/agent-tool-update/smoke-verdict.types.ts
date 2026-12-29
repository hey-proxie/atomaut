import type { SmokeKind } from "./index.types.ts";

/** The dialog a screen shows, or `null`. */
export type DialogOf = (screen: string) => string | null;

/** `prompt` reached it with no dialog; `dialog` stands at one; `not-ready` never became ready. `unrun` and `unread` are UNPROVEN, which is neither a pass nor a failure. */
export type SmokeStatus = "prompt" | "dialog" | "not-ready" | "unrun" | "unread";

/** One smoke start, judged: the seat kind, the status, the pane's last lines, and the detail. */
export type SmokeResult = { kind: SmokeKind, status: SmokeStatus, pane: string, detail: string };

/** A plain text check for a screen that stops a session: the dialog's name, and the patterns that name it. */
export type PlainDialog = { name: string, any: RegExp[] };
