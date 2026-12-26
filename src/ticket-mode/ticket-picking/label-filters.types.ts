/** A label of a ticket: its name, and the group it is in (null for none). */
export type ViewLabel = Readonly<{ name: string; group: string | null }>;

/** A label's remembered choice's group: the label's group, or null for a label in no group. */
export type ChoiceGroup = Readonly<{ group: string | null }>;

/** A ticket that can be filtered by its labels. */
export type Labelled = Readonly<{ labels?: readonly ViewLabel[] }>;

/** One chip of a label row: the label it stands for (null for no label), its text, how many tickets it matches, its choice, and whether it is pressed. */
export type LabelChip = Readonly<{ label: string | null; text: string; count: number; choice: string; pressed: boolean }>;

/** A row of label chips, one row for each group of labels. */
export type LabelRow = Readonly<{ group: string | null; name: string; chips: readonly LabelChip[]; all: boolean }>;

/** The lists a label row is worked out from: the tickets listed, and the wider list that names a chosen label. */
export type ListOptions = { listed?: readonly Labelled[]; universe?: readonly Labelled[] };

/** The tickets of one group of labels, with how many of them each label holds and the labels chosen. */
export type RowSource = { group: string | null; counts: Map<string, number>; tickets: readonly Labelled[]; chosen: ReadonlySet<string> };

/** A test's ticket with a key, which may carry labels. */
export type LabelledTicket = Labelled & { key: string };
