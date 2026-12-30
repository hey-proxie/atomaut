import type { LostPoll } from "./lost-poll.types.ts";

export const lostPoll = (cause: unknown): LostPoll => Object.assign(new Error("the poll got no answer", { cause }), { isLostPoll: true as const });

export const isLostPoll = (error: unknown): error is LostPoll => (error as Partial<LostPoll> | null)?.isLostPoll === true;
