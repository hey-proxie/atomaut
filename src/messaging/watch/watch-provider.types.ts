/** The root of a checkout and the home that holds its secrets. */
export type WorldPaths = { root: string; home: string; };

/** The options a test host is set up with: the summary and announcements it declares, and the token's mode. */
export type HostOptions = {
  tokenMode?: number; paired?: boolean; summary?: { at?: string; timezone?: string; }; announcements?: { content?: string; mode?: number; written?: boolean; };
};

/** The query a GitHub reader is asked for, by its label. */
export type LabelQuery = { label: string; };

/** The init a fake Telegram is sent with, of which the body is read. */
export type FetchInit = { body?: string; };
