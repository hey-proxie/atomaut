import type { CheckResult } from "../api/types.ts";

/** One of a row's closes: the result it gives, the words of its button, and the question its field asks. */
export type CloseOption = Readonly<{ result: CheckResult; button: string; question: string }>;

/** A row's posts: each resolves to null once the board took it (and the queue is read again, so the row leaves), or to the board's sentence when it refused. */
export type AfterMergeActions = Readonly<{
  close: (id: string, result: CheckResult, evidence: string) => Promise<string | null>;
  decide: (id: string, writer: string | null) => Promise<string | null>;
}>;
