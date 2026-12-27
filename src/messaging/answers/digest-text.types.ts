/** One held-back notification: its kind, its text and the key of the request it is about. */
export type DigestEntry = { kind: string; text: string; key: string; };

/** What one entry of the announcements' digest said, as its ledger line keeps it. */
export type DigestPart = { key: string; text: string };

/** The announcements' digest: its text and the held entries the text holds. */
export type AnnouncementDigest<Entry extends DigestEntry = DigestEntry> = { text: string; covered: Entry[] };
