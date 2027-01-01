/**
 * Types of `in-turn.ts`.
 */
export type Work<Item, Answer> = (item: Item, at: number) => Promise<Answer>;
