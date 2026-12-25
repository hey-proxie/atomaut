/** A seat the pool lists, with its status. */
export type Agent = { label: string, status: string };

/** An order the gate makes about a red pull request, with its fallback when its owner is gone. */
export type PullRequestOrder = { session: string, fallback?: string, fallbackOnlyIfAbsent?: boolean, fallbackPrompt?: string, causeKey: string, prompt: string, cause: string };

/** The answer that routes an order to nobody, saying why. */
export type RefusalRoute = { refusal: string };

/** One prompt the delivery sends to a seat: its label and its text. */
export type DeliveredPrompt = { label: string, text: string };
