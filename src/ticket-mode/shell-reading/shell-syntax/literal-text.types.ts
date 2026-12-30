/** A piece of text taken as written: its value, and where the reading goes on after it. */
export type Literal = Readonly<{ value: string; end: number }>;

/** Where a heredoc body is read: the text, the place its first line starts, and whether that is inside a substitution, where a `)` may follow the marker. */
export type HeredocPlace = Readonly<{ text: string; from: number; isNested: boolean }>;

/** How one kind of quoted text is read: the character that closes it, and what stands at a place in it. */
export type Quoting = Readonly<{ closing: string; character: (text: string, from: number) => Literal }>;
