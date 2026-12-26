/** The `hosts.yml` text a test writes for the person's account and for each org account; `null` leaves that folder out. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the fixture gives a left-out bot config its default text, and a test passes null to leave that folder out
export type GhHostFiles = { person: string | null, workers?: string | null, leads?: string | null };
