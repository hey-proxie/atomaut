import type { Browser } from "playwright-core";

/** A running site: its origin, and how to stop it. */
export type Site = Readonly<{ origin: string; stop: () => Promise<void> }>;

/** The site and the browser a page check's file shares: started before its first test and closed after its last. */
export type SharedSite = { site: Site; browser: Browser };

/** Reads what a stream has written so far, as text. */
export type TextReader = () => string;
