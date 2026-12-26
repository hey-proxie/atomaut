import type { DecisionUse } from "../decisions/decision-provider.ts";
import type { QuestionName, TriageState } from "./triage-provider.ts";

/** `drop` is still a label the route understands (it is held, the same as `digest`), but {@link triageOrder} composes only `wake` and `digest`. */
export type Label = "wake" | "digest" | "drop";

/**
 * What the provider sees of one order: structured facts and never its text. `lastDeliveredMinutesAgo` is `null` when no delivery of the same `causeKey` to the same seat is known,
 * and a field a caller does not know is left ABSENT, because "not known" and "no" are different states and must not share a value.
 */
export type TriageOrder = {
  cause?: string; causeKey?: string; session?: string;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- triage-route.ts gives null when no delivery is known and leaves the field out when it was not asked, and the provider is sent the two differently
  lastDeliveredMinutesAgo?: number | null; mainRed?: boolean; chairmanDirection?: boolean;
};

/** What the provider said to one question, before any floor: its `value` and `confidence`. Each is absent when the provider gave none (a refusal, a malformed answer). */
export type Said = { value?: string; confidence?: number };

/**
 * `answers` are the five yes/no values composed into `route`, so a held order's log line says WHY it was held; `said` is what the provider actually answered to each, which differs from
 * `answers` wherever a floor replaced it with a fallback, so a floor can be tuned from a replay.
 */
export type Triage = { route: Label; via: "jev" | "none"; confidence?: number; reason: string; answers?: Record<string, string>; said?: Record<string, Said>; probabilities?: Readings };

/** `switches` is the caller's own say over the use; absent, the host's `triage` declaration is the switch (see {@link triageOrder}). */
export type TriageDependencies = {
  host: { triage?: Readonly<{ provider: string; keyPath?: string; minConfidence?: number }> };
  fetch?: typeof fetch;
  readKey?: (path: string) => string;
  diagnostic?: (line: string) => void;
  state?: TriageState;
  timeoutMs?: number;
  switches?: Readonly<Partial<Record<DecisionUse, boolean>>>;
};

/**
 * What the API accepts as one description in a question's `criteria` (its OpenAPI schema: `string`, `object` or `array`, #4752): text, or JSON structure the model is trained to read,
 * such as a Choice option's `what`, `not_for` and `examples` or a Score level's `summary` and `signals`. Passed through as given, never interpreted here.
 */
export type Described = string | Readonly<Record<string, unknown>> | readonly unknown[];

/**
 * One question in the provider's own vocabulary (#4628): `choice` among `criteria` (an object of descriptions by choice), or a `score` over `criteria` (an ORDERED ARRAY of level
 * descriptions: the API scores a level by its position, from zero, and rejects a `score` question without it with HTTP 422, agent-org#564).
 */
export type ProviderQuestion = { type: "choice"; instructions: string; criteria: Readonly<Record<string, Described>> } | { type: "score"; instructions: string; criteria: readonly Described[] };

/** What goes to the provider: a trimmed structured `state` and the atomic questions asked of it. */
export type ProviderRequest = { state: Readonly<Record<string, unknown>>; questions: Readonly<Record<string, ProviderQuestion>> };

/** The provider's raw `answers` by question name, or why none came back. Never thrown. */
export type ProviderReply = { answers: Record<string, unknown> } | { failed: string };


/** P(yes) per question, or `null` for a distribution the provider did not give or that could not be read: "not given", never a probability of zero. */
export type Readings = Readonly<Record<QuestionName, number | null>>;

/** The reader of the triage key, which throws when the key cannot be read. */
export type ReadKey = () => string;

/** What runs once when the key cannot be had. */
export type OnFailure = () => void;

/** The request of one `ask`, with the key and the fetch and timeout it is sent with. */
export type AskGiven = { request: ProviderRequest; key: string; fetchFn: typeof fetch; timeoutMs: number };

/** The arguments of one `postRequest`: the request, its key, the fetch, and the signal that aborts it. */
export type PostGiven = { request: ProviderRequest; key: string; fetchFn: typeof fetch; signal: AbortSignal };

/** The timer and the reply of a timeout: the reply resolves when the timer fires, and the timer is cleared once the call settles. */
export type TimeoutHandle = { reply: Promise<ProviderReply>; timer: ReturnType<typeof setTimeout> | undefined };

/** The body the API answers with: its answers, when it gave any. */
export type ProviderBody = { answers?: Record<string, unknown> };

/** The composed route of one order and the reason for it. */
export type Composed = { route: "wake" | "digest"; reason: string };

/** The reply the fake provider gives: a status, a body, or a fault. */
export type Reply = { status?: number; body?: unknown; throws?: boolean; hangs?: boolean };

/** A reply given once, or one per call. */
export type ReplySource = Reply | (() => Reply);

/** The reader of a key from a path. */
export type ReadPath = (path: string) => string;

/** One call the fake fetch recorded: where it went and how it was sent. */
export type FakeCall = { url: string; init: { body: string; method: string } };
