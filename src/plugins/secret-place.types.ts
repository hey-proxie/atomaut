/** Why the page does not take a secret, as a sentence that ends in what to do instead. */
export type NotEntered = Readonly<{ why: string }>;

/** Where a secret goes: a file or a Keychain service, as the setting holds or defaults it (a path may start `~`), and whether the setting already holds it. */
export type SecretPlace = Readonly<{ kind: "path" | "keychain"; place: string; held: boolean }>;
