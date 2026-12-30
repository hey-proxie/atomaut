import type { Ask } from "./ask-fold.types.ts";

/** The open asks of a list being rewritten, and the fingerprint of that set. */
export type ListRewrite = { open: Ask[]; fingerprint: string; };

/** The message ref of the pinned list, the text it is edited to, and its fingerprint. */
export type ListEdit = { messageRef: string; text: string; fingerprint: string; };

/** The text of a new pinned list, and its fingerprint. */
export type ListSend = { text: string; fingerprint: string; };
