/** Where the files a run names are looked for, and how. */
export type NamedFilesSeams = Readonly<{ cwd?: string; exists?: (path: string) => boolean }>;
