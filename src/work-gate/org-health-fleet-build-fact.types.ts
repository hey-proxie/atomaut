/** The fleet-build reader a tick is handed: it answers the open incident, or whatever the read gives back. */
export type FleetBuildIncidentReader = () => unknown;

/** The order a tick delivers, as the test reads it: its subject, the session it goes to and its prompt. */
export type Order = { subject: string; session: string; prompt: string };
