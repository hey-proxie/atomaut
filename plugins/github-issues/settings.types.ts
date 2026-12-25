/** Where the token is read from: the macOS Keychain by service name, or a mode-600 file. */
export type TokenSource = Readonly<{ keychain: string } | { path: string }>;

/** A token source read from the macOS Keychain by its service name. */
export type KeychainSource = { keychain: string };

/** A token source read from a file at a path. */
export type FileSource = { path: string };
