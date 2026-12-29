/** The props of a package the registry refused: its name, and why and how it was refused. */
export type RefusedPackageProps = Readonly<{ plugin: string; failure: Readonly<{ why: string; fix: string }> }>;
