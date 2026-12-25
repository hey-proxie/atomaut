/** The message, option and reply a press's comment is written from. */
export type CommentFields = { ref: string; at: string; option: { id: string; label: string; } | null; text: string | null; };
