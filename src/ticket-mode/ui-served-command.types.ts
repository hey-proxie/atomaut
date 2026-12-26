/** The page a build's root page sends the browser to, and that page's `<title>`, or null when the build has no such page. */
export type Landing = Readonly<{ path: string; title: string | null }>;

/**
 * The build `/` serves: its folder, the release tag of the version folder that holds it (null for a checkout's `ui/dist/`), whether it is this version's own and not an older release's, its root page's `<title>`,
 * and the page that root page sends the browser to. The board's root page is a redirect (`Redirecting to /tickets`), so the title that says the build is Atomaut (`Atomaut: Tickets`) is the landing page's.
 */
export type ServedBuild = Readonly<{ dir: string; version: string | null; own: boolean; title: string | null; landing: Landing | null }>;

/** Which UI the board of the tool folder `root` serves at `/`. `build` is null when none was found, and `noBuild` then says which page the board shows instead. */
export type UiServed = Readonly<{
  version: string | null;
  root: string;
  build: ServedBuild | null;
  noBuild: "updating" | "missing" | null;
  looked: readonly string[];
  /** Where `/next` leads. */
  next: string;
}>;

/** The command's exit code, and what it prints: on stderr when it could not answer (`refused`), else on stdout. */
export type UiServedResult = Readonly<{ code: number; out: string; refused?: true }>;

/** What a test release is made of: its files by path, and whether it ships a UI build of its own. */
export type ReleaseOptions = { files?: Readonly<Record<string, string>>; ships?: boolean };

/** A check run against the page of a test board, given the board's address. */
export type ServedCheck = (base: string) => Promise<unknown>;


/** Renders what `/` serves as the text the command prints. */
export type UiServedRender = (served: UiServed) => string;
