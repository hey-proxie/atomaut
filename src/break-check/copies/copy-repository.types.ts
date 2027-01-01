/** What the repository of a copy is made from. */

/** What a copy takes from its checkout: its object format, the absolute paths of its objects and of the file that says where its history is cut off, and its `HEAD` and `origin/main` commits where it has them, and the address of its `origin`, empty for none. */
export type History = Readonly<{ format: string; objects: string; shallow: string; head: string | null; base: string | null; origin: string }>;
