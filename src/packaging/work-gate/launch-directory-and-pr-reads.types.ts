/** The cause and prompt of one order a read of the decision rows produced. */
export type CausedOrderPrompt = { cause: string; prompt: string };

/** One pull request with the numbers of the rows its body closes. */
export type PrWithCloses = { number: number; closes: number[] };
