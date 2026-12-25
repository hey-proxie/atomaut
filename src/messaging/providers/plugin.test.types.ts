/** The body of a request a fake fetch is given: the only part of it the telegram fake reads. */
export type WireInit = { body: string };

/** The fields of a messaging module's capabilities the spoken check reads. */
export type SpokenCapabilities = { spoken: boolean };

/** The fields a manifest may declare that the spoken check reads, each optional. */
export type ManifestOptions = { spoken?: boolean };
