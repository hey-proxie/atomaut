/** Every link is a plain address, as on the boards, so moving between pages is a page load. */

/**
 * Where the build is served, as a prefix of every address: empty, the site's root. Astro's `base` is `BASE || "/"`. `ui/test/package.test.ts` holds it to the Astro config's `base`, so the two cannot drift.
 */
export const BASE = "";

/** The sections of Settings, in the order the boards list them. */
export const SETTINGS_SECTIONS = [
  { id: "models", label: "Models" },
  { id: "workers", label: "Workers" },
  { id: "machine", label: "Machine" },
  { id: "plugins", label: "Plugins" },
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["id"];

/** The page a route shows: Tickets, Runs, one run, Outcomes, Lessons, or a section of Settings. */
export type Page = "tickets" | "runs" | "run" | "outcomes" | "lessons" | SettingsSection;

export const ticketsHref = `${BASE}/tickets`;
export const runsHref = `${BASE}/runs`;
export const outcomesHref = `${BASE}/outcomes`;
export const lessonsHref = `${BASE}/lessons`;
/**
 * A run's own page, `/runs/<key>`.
 * @param key the run's key, which is encoded in the address
 */
export const runHref = (key: string): string => `${BASE}/runs/${encodeURIComponent(key)}`;
/** The Settings link at the bottom of the sidebar goes to Models, the first section. */
export const settingsHref = `${BASE}/settings/models`;
export const settingsSectionHref = (section: SettingsSection): string => `${BASE}/settings/${section}`;

/**
 * The page a path shows, given the section of the site it was served from: the runs page serves `/runs/<key>` too, since a static build cannot list the keys.
 * @param section the page of the site the path was served from
 * @param pathname the path the page shows
 */
export function pageOf(section: Page, pathname: string): Page {
  return section === "runs" && runKeyOf(pathname) !== null ? "run" : section;
}

/**
 * The run a path names, `/runs/<key>`, or null for the runs list. A key is one path segment.
 * @param pathname the path to read
 */
export function runKeyOf(pathname: string): string | null {
  const [, segment = ""] = /^\/runs\/([^/]+)\/?$/.exec(pathname) ?? [];
  return segment === "" ? null : decodedSegment(segment);
}

/**
 * A `segment` that is not a valid encoding is the key as written.
 * @param segment the key as it appears in the path
 */
function decodedSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The document title of each page, as the boards give it. */
export const TITLES: Readonly<Record<Page, string>> = {
  tickets: "Atomaut: Tickets",
  runs: "Atomaut: Runs",
  run: "Atomaut: Run detail",
  outcomes: "Atomaut: Outcomes",
  lessons: "Atomaut: Lessons",
  models: "Atomaut: Settings, Models",
  workers: "Atomaut: Settings, Workers",
  machine: "Atomaut: Settings, Machine",
  plugins: "Atomaut: Plugins",
};

/**
 * Whether a page is one of Settings' sections, which also mark the Settings link.
 * @param page the page to test
 */
export const isSettingsPage = (page: Page): page is SettingsSection => SETTINGS_SECTIONS.some(({ id }) => id === page);
