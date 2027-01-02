/** Types of the routes' answers, as the acting reads them. */

/** What a route that refuses answers. */
export type Refused = Readonly<{ error?: unknown }>;

/** What a filing that the tracker took answers. */
export type Filed = Readonly<{ key: string; findings: readonly string[]; unmarked?: string }>;
