/** A person in the tracker: the id that tells two people with one name apart, and the name shown. */
export type Person = Readonly<{ id: string; name: string }>;

/** The signed-in person, as `/api/config` names them: null when the tracker could not say. */
export type Viewer = Person | null;

/** The part of a ticket this module reads: its key, and its assignee, `null` for a ticket nobody has. Absent from a source that reads none. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the tracker's answer: null when nobody is assigned (plugins/linear/ticket-fields.ts:46, plugins/github-issues/issues.ts:99), and absent from a source that does not read assignees (the same field in plugins/contracts/tracker-records.types.ts)
export type Owned = Readonly<{ key: string; assignee?: Person | null }>;

/** Who holds the open tickets, as an instance counts them for an Assignee row whose list holds only the key's own. */
export type Held = Readonly<{ people: readonly Readonly<{ id: string; name: string; count: number }>[]; unassigned: number; total: number }>;

/** One chip of the Assignee row: the scope it chooses, what it reads, how many listed tickets it matches, and whether it is chosen. */
export type ScopeChip = Readonly<{ scope: string; text: string; count: number; pressed: boolean }>;

/** A person other than the signed-in one, with the number of listed tickets they hold. */
export type PersonCount = Readonly<{ name: string; count: number }>;

/** What the chips of the Assignee row are made of: the signed-in person, what the instance counts as held, and the wider list. */
export type ScopeOptions = Readonly<{ viewer: Viewer; held?: Held; universe?: readonly Owned[] }>;
