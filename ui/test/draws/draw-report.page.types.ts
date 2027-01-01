export type Appended = Readonly<{ viewport: { width: number; height: number }; into: string; html: string }>;

/** The page global that a page draws with: its draw watch, which says whether something is still loading and whether it has counted a skeleton. */
export type DrawGlobal = Readonly<{ __atomautDraw: Readonly<{ busy: () => boolean; skeleton: boolean }> }>;

/** What a test that holds the page's frame callbacks back leaves in the page, to let them run. */
export type HeldFrames = Readonly<{ releaseFrames: () => void }>;

/** Lets a held read through. */
export type Opener = () => void;
