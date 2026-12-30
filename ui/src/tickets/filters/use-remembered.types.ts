/** A set of strings remembered in this browser under `name`: what it holds now, how to replace it, and how to take one value in or out. A browser that refuses storage just forgets it. */
export type Remembered = Readonly<{ values: ReadonlySet<string>; replace: (next: ReadonlySet<string>) => void; toggle: (value: string) => void }>;
