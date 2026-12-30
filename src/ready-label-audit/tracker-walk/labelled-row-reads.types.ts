/** A listed row as the read returned it, with each field still unchecked. */
export type UncheckedRowEntry = { number?: unknown, title?: unknown, labels?: unknown, body?: unknown };

/** A ready-rows entry whose number, title, labels and body were checked to be present. */
export type CheckedRowEntry = { number: number; title: string; labels: unknown[]; body: string };

/** A label as GitHub returned it, whose name may be missing. */
export type NamedLabelEntry = { name?: unknown };

/** The read of the open rows carrying one label: what it is for, the label, and the GraphQL selection of each row. */
export type LabelledRowsRead = { what: string; label: string; select: string; };
