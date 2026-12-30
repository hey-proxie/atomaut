import type { MintStage } from "./failure.types.ts";

/** The reply `fetch` gives: its status, and the text of its body. */
export type Reply = { status: number, text: () => Promise<string>, headers?: { get: (name: string) => string | null } };

/** `fetch`, narrowed to what is used, so a test hands in a recorder and nothing reaches the network. */
export type Fetch = (url: string, init: { method: string, headers: Record<string, string> }) => Promise<Reply>;

/** `absent` is a status that is an answer of its own: the request then reads as null. */
export type GithubRequest = { url: string, method: string, jwt: string, expect: number, stage: MintStage, absent?: number };
