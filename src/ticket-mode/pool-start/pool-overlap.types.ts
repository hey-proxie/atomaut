/** The test body run inside a fresh temporary folder, given that folder's path. */
export type TemporaryBody = (root: string) => Promise<void>;
