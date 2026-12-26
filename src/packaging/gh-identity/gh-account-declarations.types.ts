/** The `hosts.yml` text a test writes for the person's account and for each org account; `null` leaves that folder out. */
export type GhHostFiles = { person: string | null, workers?: string | null, leads?: string | null };
