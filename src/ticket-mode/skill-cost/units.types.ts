/** What a skill's span held when a turn was made in it: the context of its first turn, the tokens of skill text loaded since, and the tokens of it the carried conversation already held. */
export type SpanState = { carried: number; instructions: number; held: number };
