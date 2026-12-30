import type { IntentMatcher } from "../../intent.types.ts";
import type { Vad } from "../vad.ts";
import type { ForwardContext } from "./forwarding.types.ts";

/** What a conversation is made of: what an utterance is forwarded with, the intent matcher and the detector. */
export type ConversationParts = Readonly<{ context: ForwardContext; matcher: IntentMatcher; vad: Vad }>;
