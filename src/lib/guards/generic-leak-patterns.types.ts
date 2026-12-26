/** One pattern a leak scan looks for, with the hint that says what to write instead when it is given. */
export type LeakPattern = { name: string; pattern: RegExp; hint?: string };
