import type { Stand } from "../../test/fixtures.types.ts";

/** The options of the page a test draws: the stand it reads (the Runs stand when none is given), and whether to wait until the page has drawn. */
export type PageOnOptions = Readonly<{ stand?: Stand; ready?: boolean }>;
