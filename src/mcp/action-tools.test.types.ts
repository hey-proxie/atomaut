import type { Call } from "./board/fake-board.test.support.types.ts";

/** What a test's call of an action tool answers: its text, whether it is an error, and the calls it sent. */
export type ActRun = Readonly<{ text: string; isError?: boolean; calls: Call[] }>;
