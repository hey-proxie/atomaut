/** What the attention list answers with when it is read in detail: its items, each with the ask, the reason and the act. */
export type AttentionItemsReply = { items: { ask: string; reason: string; act: string }[] };

/** What a session answer returns: the text it says, and whether the board refused it. */
export type AnswerReply = Readonly<{ text: string; isError?: boolean }>;

/** The call that answers a session ask: the text sent and the result given, which answers with the board's reply. */
export type AnswerCall = (sent: string, result: string) => Promise<AnswerReply>;
