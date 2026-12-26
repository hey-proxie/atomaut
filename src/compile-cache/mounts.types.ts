/** One mount of the host: the point it is mounted at, and its mount options */
export type Mount = Readonly<{ point: string; options: readonly string[] }>;
