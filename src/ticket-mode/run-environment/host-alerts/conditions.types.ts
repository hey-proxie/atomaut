/** An alert before it has a time: its id and sentence, and the time the condition says of itself, when it does (a soft lockup's is its log line's). */
export type Condition = Readonly<{ id: string; sentence: string; at?: number }>;
