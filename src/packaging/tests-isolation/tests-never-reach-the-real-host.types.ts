/** The shape of the `ui/` project entries the real rstest config declares, as far as this file reads them. */
export type UiProject = { name: string; globalSetup?: string[]; setupFiles?: string[] };

/** What a canary run resolved: the host and declaration files it read, and the ticket run's name for the live host. */
export type ResolvedPaths = { hosts: string[]; declaration: string; ticketHost: string | null };
