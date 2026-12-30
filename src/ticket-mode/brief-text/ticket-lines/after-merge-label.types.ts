/** The label a line begins with (`After merge:`), as it is read. Types only. */

/** What a labelled line says past its label: the words after it, and the `by <who>:` or `on <where>:` clause a comma may lead to. */
export type Labelled = Readonly<{ rest: string; clause: Readonly<{ word: "by" | "on"; who: string }> | null }>;
