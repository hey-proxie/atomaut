/** The fields of `package.json` the checks read: its dependencies, its dev dependencies, and whether it is private. */
export type PackageManifest = { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; private?: boolean };

/** An entry of the Astro config's integrations, which may carry a name. */
export type NamedIntegration = { name?: string };
