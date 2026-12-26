/** A key a migration takes out of the file, and the key that replaces it. */
export type Rename = Readonly<{ from: string; to: string }>;

/** What a migration does to the text of a host file: nothing, a new text, or a refusal with its reason. */
export type FormatChange = Readonly<{ kind: "unchanged" } | { kind: "changed"; text: string } | { kind: "refused"; reason: string }>;

/** One numbered change to the shape of a host file, run once at update. */
export type HostMigration = Readonly<{
  /** The format number the file has once this entry ran. */
  to: number;
  /** One line for the update's log. */
  says: string;
  /** The first release that reads the new form. */
  readableFrom: string;
  /** Each old key this release's readers no longer read. */
  removes: readonly Rename[];
  change: (text: string, toolLink: string | null) => Promise<FormatChange>;
}>;

/** What a run of the migrations is given: the file, the version folders the runs hold (null when the queue cannot be read), the installed tool's `current` link (null when there is none), the clock and where warnings go. */
export type HostFormatMove = Readonly<{
  hostPath: string;
  heldRoots: () => readonly string[] | null;
  toolLink: () => string | null;
  now: () => Date;
  warn: (line: string) => void;
  migrations?: readonly HostMigration[];
}>;

/** The file as it was read, and the entries above its number. */
export type Pending = Readonly<{ text: string; from: number; entries: readonly HostMigration[] }>;

/** The file after the entries that ran, and which ran. */
export type Applied = Readonly<{ text: string; ran: readonly HostMigration[] }>;

/** The state of a run between its entries: what is done, the held version folders, the installed link and where warnings go. */
export type EntryRun = Readonly<{ done: Applied; roots: readonly string[] | null; link: string | null; warn: HostFormatMove["warn"] }>;

/** A parsed host file as far as its format number goes. */
export type HostWithFormat = Readonly<{ formatVersion?: unknown }>;

/** What a run over a host file left, and what it warned. */
export type RanHost = Readonly<{ left: boolean; warned: string[] }>;
