/** One change: the value at `path` becomes `value`, or the key at `path` is removed with its separator. */
export type Edit = Readonly<{ path: readonly string[]; value: unknown }> | Readonly<{ path: readonly string[]; remove: true }>;

/** A key of an object in the text, with where its member starts and the value it holds. */
export type Member = { key: string; keyStart: number; value: Node };

/** A value's span in the text; for an object, its members in order, and for a list, its items. */
export type Node = { start: number; end: number; members?: Member[]; items?: Node[] };

/** How the text is laid out: its line end, and the indentation one level of nesting adds. */
export type Layout = { eol: string; unit: string };

/** The object a change is made in, or the key the walk to it stops at when that key is not there. */
export type Target = { object: Node } | { missing: number; parent: Node };

/** A change made to the object `setIn` is given: the text, the object, the edit and the layout. */
export type SetInChange = { text: string; object: Node; edit: Edit; layout: Layout };
