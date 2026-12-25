/** A check that runs with the Mac platform in place: the test's own expectations. */
export type PlatformCheck = () => Promise<void>;

/** The navigator's platform, as a test sets it over the browser's: optional, so the test can remove it again. */
export type PlatformOverride = { platform?: string };
