/** Where a test's Linear key comes from: the keychain item's name, or a key file's path, each undefined when not used. */
export type KeySource = { keychain: string | undefined; keyFile: string | undefined };
