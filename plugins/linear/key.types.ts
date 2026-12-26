/** The Keychain item a key is read from, by its service name. */
export type KeychainKey = { keychain: string };

/** Runs the macOS `security` program with these arguments, and answers its stdout. */
export type SecurityRun = (arguments_: string[]) => string;

/** Reads the text of the file at a path. */
export type FileRead = (path: string) => string;
