/** The filesystem reads the launch check and the snapshot directory make, injectable so a test drives them with the shapes git writes. */
export type GitFs = { exists: (path: string) => boolean, isDirectory: (path: string) => boolean, read: (path: string) => string };
