/** The scope a command starts in (`unit`) and the one it moves itself to (`moved`), both of `slice`. */
export type MovedScope = Readonly<{ slice: string; unit: string; moved: string }>;
