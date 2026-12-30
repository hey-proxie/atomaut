/** The packages a manifest declares as dependencies, by name, with the range each declares. */
export type DeclaredPackagesOf = { packages: Record<string, string>; };

/** A manifest that cannot be read, with the reason it cannot be. */
export type UnreadableManifest = { unreadable: string; };
