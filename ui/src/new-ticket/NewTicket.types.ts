import type { ConfigView } from "../api/types.ts";

/** The props of the New ticket strip and its dialog. */
export type NewTicketProps = Readonly<{ config: ConfigView; paused: string | null; open: boolean; onClose: CloseDialog }>;

/** Hides the New ticket dialog. */
export type CloseDialog = () => void;
