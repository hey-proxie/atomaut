/** One set of gaps of one pull request's head, by its digest. */
export type ToldSet = Readonly<{ url: string; head: string; digest: string }>;

/** For each pull request, the head last given gaps, and the digests of the sets given at it. */
export type Told = Readonly<Record<string, Readonly<{ head: string; sets: readonly string[] }>>>;

/** The part of an entry of the record that is read: its sets, which a file that is not a record may lack. */
export type ToldEntryParts = { sets?: unknown };
