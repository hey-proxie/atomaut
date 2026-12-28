import type { RefObject } from "react";

import type { ConfigView } from "../api/types.ts";
import type { ManualOptions } from "./new-ticket-model.types.ts";
import type { CloseDialog } from "./NewTicket.types.ts";
import type { NewTicketRequest } from "./use-new-ticket-request.types.ts";

/** The props of the New ticket dialog: the request, the config, whether it is paused, the manual choices, and what closes it. */
export type DialogProps = Readonly<{ request: NewTicketRequest; config: ConfigView; /** The SSH connection that cannot be reached, whose pause holds Write ticket; null while it can. */ paused: string | null; options: ManualOptions; onClose: CloseDialog }>;

/** The props of the dialog's body: the request, the config, the pause, the manual choices, and the request's box. */
export type DialogBodyProps = Readonly<Pick<DialogProps, "request" | "config" | "paused" | "options"> & { field: RefObject<HTMLTextAreaElement | null> }>;

/** The props of the dialog's footer: the pills, Cancel, and Write ticket. */
export type FooterProps = Pick<DialogProps, "request" | "config" | "paused" | "onClose">;

/** The props of the dialog's heading, which has the close button. */
export type DialogHeadProps = Readonly<{ onClose: CloseDialog }>;

/** The props of the Write ticket button. */
export type WriteButtonProps = Readonly<{ request: NewTicketRequest; paused: string | null; queues: boolean }>;

/** The props of the writer's pill. */
export type WriterPillProps = Readonly<{ config: ConfigView }>;

/** The props of the pill that names the queue. */
export type QueuePillProps = Readonly<{ config: ConfigView }>;

/** The props of a footer pill: its name, its choice, its labels, and its class. */
export type ChoicePillProps = Readonly<{ name: string; choice: string; title: string; label: string; className?: string }>;

/** The props of the box of a refused request. */
export type RefusedBoxProps = Readonly<{ sentence: string }>;

/** The props of the request's box. */
export type RequestFieldProps = Readonly<{ request: string; onChange: (request: string) => void; field: RefObject<HTMLTextAreaElement | null> }>;
