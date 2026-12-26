/** How the herdr step is styled: whether ✓ and ✗ are drawn in colour, and whether the detail lines show. */
export type StepStyle = Readonly<{ color: boolean; verbose: boolean }>;

/** The herdr that is in place: the path of its binary, and its version when it was installed now. */
export type InstalledHerdr = { path: string; version: string };

/** What installing one agent integration did: the sentence when it installed, or the failure and the command to run. */
export type IntegrationOutcome = Readonly<{ done: string; failure: string | null }>;
