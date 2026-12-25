/** What the check reads of the pool: the host file its runs are handed, and the read the instance gives. */
export type HostFileCheckPool = Readonly<{ hostFile: string | undefined; deps: Readonly<{ hostFileReadable?: (path: string) => boolean }> }>;
