/** What the probe of this machine found: the Chrome binary's path, or why none was found. */
export type ChromeProbe = { found: string } | { missing: string };
