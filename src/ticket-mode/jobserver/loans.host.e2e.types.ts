/** The scope `unit` of `slice` whose work grows once the file `busier` is there. */
export type IdleScope = Readonly<{ slice: string; unit: string; busier: string }>;
