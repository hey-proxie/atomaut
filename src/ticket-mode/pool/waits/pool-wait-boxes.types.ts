/** What a test's fleet looks like: who holds each held box, and the trials and the out boxes. */
export type FleetShape = { held?: Readonly<Record<string, string>>; trials?: Readonly<Record<string, string>>; out?: Readonly<Record<string, string>> };

/** The fleet at one read. */
export type ReadFleet = () => FleetShape;

/** Further items of a run's wait, what the code host says of a pull request, and whether herdr refuses prompts. */
export type WaitingOptions = { extra?: object[]; pullState?: () => "OPEN" | "MERGED"; refuse?: boolean };
