export type Appended = Readonly<{ viewport: { width: number; height: number }; into: string; html: string }>;

/** The page global that the Plugins page draws with: its draw watch, which says whether something is still loading. */
export type DrawGlobal = Readonly<{ __atomautDraw: Readonly<{ busy: () => boolean }> }>;

/** Lets a held read through. */
export type Opener = () => void;
