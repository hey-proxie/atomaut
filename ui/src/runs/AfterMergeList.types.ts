import { type Dispatch, type SetStateAction } from "react";

import type { AfterMergeCheck, CheckResult, ConfigView } from "../api/types.ts";
import type { CloseOption } from "./after-merge-actions.types.ts";
import type { AfterMergeActions } from "./after-merge-actions.types.ts";
export type RowProps = Readonly<{ check: AfterMergeCheck; now: number; disabled: boolean; actions: AfterMergeActions }>;

/** The props of the After-merge list: the checks of the ticket, and whether its actions are off. */
export type AfterMergeListProps = Readonly<{ checks: readonly AfterMergeCheck[]; disabled: boolean }>;

/** The props of a list of After-merge rows: the checks, and the shared row inputs each row is given. */
export type AfterMergeRowsProps = Readonly<{ checks: readonly AfterMergeCheck[]; row: Omit<RowProps, "check"> }>;

/** The props of a check drawn at a time: the check and the time now. */
export type CheckNowProps = Readonly<{ check: AfterMergeCheck; now: number }>;

/** The props of the buttons of a failed check: whether they are off, and what file a follow-up or say there is none. */
export type FailedActionsProps = Readonly<{ disabled: boolean; onFile: () => void; onNoFollowUp: () => void }>;

/** The props of the notes under a failed check: the check, any refusal, whether a follow-up is being filed, and what happens when one is queued or closed. */
export type FailedNotesProps = Readonly<{ check: AfterMergeCheck; refusal: string | null; filing: boolean; onQueued: (run: string) => void; onClose: () => void }>;

/** The props of a check's title: the check. */
export type TitleProps = Readonly<{ check: AfterMergeCheck }>;

/** The props of the follow-up dialog: the check, the configuration, and what happens when a run is queued or the dialog closes. */
export type FollowUpDialogProps = Readonly<{ check: AfterMergeCheck; config: ConfigView; onQueued: (run: string) => void; onClose: () => void }>;

/** The props of the buttons that close a check: whether they are off, and the answer a press gives. */
export type CloseButtonsProps = Readonly<{ disabled: boolean; isParkable: boolean; onAsk: (result: CheckResult | "later") => void }>;

/** The props of the field that asks for the evidence that closes a check: its question, the time for a park (null for a close), the send, and the cancel. */
export type CloseFieldProps = Readonly<{ question: string; now: number | null; onSend: (evidence: string, until: string) => Promise<string | null>; onCancel: () => void }>;

/** The inputs of sending a field: the post of what it holds, and the setters of the sending and refusal state. */
export type CloseSend = Readonly<{ post: Post; setSending: Dispatch<SetStateAction<boolean>>; setRefusal: Dispatch<SetStateAction<string | null>> }>;

/** The props of the evidence input of a check: its question, its text and the setter of the text. */
export type CloseInputProps = Readonly<{ question: string; text: string; setText: (text: string) => void }>;

/** The props of the day input of a park: the current time, which limits it, the day and its setter. */
export type UntilInputProps = Readonly<{ now: number; until: string; setUntil: (until: string) => void }>;

/** The props of the send and Cancel buttons of an evidence field: the send's words, whether it may be sent, whether it is being sent, the send, the cancel and any refusal. */
export type CloseActionsProps = Readonly<{ label: string; isReady: boolean; sending: boolean; send: () => Promise<void>; onCancel: () => void; refusal: string | null }>;

/** The props of the field a pressed button opens: the button, the check's id, the time now, the posts, and what closes the field. */
export type AskedFieldProps = Readonly<{ asked: CloseOption; id: string; now: number; actions: AfterMergeActions; onDone: () => void }>;

/** Sends what a field holds, and resolves to the board's refusal or null. */
export type Post = () => Promise<string | null>;
