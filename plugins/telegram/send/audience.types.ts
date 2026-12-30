/** The chat each audience is sent to, by the audience's name. */
export type ChatFor = Record<string, number | string>;

/** Where a message is routed: its audience, its buttons, and the message it replies to. */
export type MessageRouting = { audience?: string; actions?: unknown[]; replyTo?: string; };

/** Whether a channel is set up for announcements. */
export type ChannelFlag = { hasChannel: boolean; };
