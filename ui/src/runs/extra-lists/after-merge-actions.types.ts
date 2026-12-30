import type { CheckResult, CloseRequest, ParkRequest } from "../../api/types.ts";

/** One of a row's closes, or its park: the result it gives, the words of its button, and the question its field asks. */
export type CloseOption = Readonly<{ result: CheckResult | "later"; button: string; question: string }>;

/** A row's posts: each resolves to null once the board took it (and the queue is read again, so the row leaves), or to the board's sentence when it refused. */
export type AfterMergeActions = Readonly<{
  close: (id: string, result: CheckResult, evidence: string) => Promise<string | null>;
  park: (id: string, until: string, evidence: string) => Promise<string | null>;
  decide: (id: string, writer: string | null) => Promise<string | null>;
}>;

/** Sends a close or a park of the check `id`, and resolves to the board's refusal or null. */
export type PostCheck = (id: string, sent: CloseRequest | ParkRequest) => Promise<string | null>;
