/** A query the route refuses, and what it says of it. */
export type RefusedQuery = Readonly<{ name: string; query: Record<string, string>; says: RegExp }>;
