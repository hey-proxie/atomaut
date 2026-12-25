import type { Build } from "./chromium.ts";

/** What is known about one build here: its binary, or null when Playwright installed none, and the shared libraries it lacks. */
export type BuildReport = Readonly<{ build: Build; binary: string | null; missing: readonly string[] }>;

/** Each build's report, and why the check could not run at all (`playwright-core` is not in this checkout), or null when it ran. */
export type ChromiumReport = Readonly<{ builds: readonly BuildReport[]; unchecked: string | null }>;

/**
 * Asks the machine what it has: each build's binary, and what `ldd` says a binary lacks. The probe is injected, so a test asks nothing of the machine.
 */
export type ChromiumProbe = Readonly<{
  /** The binary of `build`'s folder under `revision`, or null when none is there. */
  binary: (build: Build, revision: string) => string | null;
  /** `ldd`'s output for a binary, or null where there is no `ldd` to ask. */
  ldd: (binary: string) => string | null;
  /** `browsers.json` of the installed `playwright-core`, or null when it is not installed in this checkout. */
  browsersJson: () => string | null;
}>;

/** Where a build's binary is searched for: the folder, the file names it may go by, and how many folders down to look. */
export type BinarySearch = { directory: string; names: readonly string[]; depth: number };

/** One browser's entry in `browsers.json`: its name and its revision. */
export type BrowserEntry = { name: string; revision: string };
