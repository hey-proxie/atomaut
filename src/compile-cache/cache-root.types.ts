/** A version folder of the cache: its name, the Node version it is for, and whether its removal has begun */
export type CacheFolder = Readonly<{ name: string; version: string; doomed: boolean }>;
