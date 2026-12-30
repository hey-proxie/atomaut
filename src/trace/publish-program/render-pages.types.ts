/** One page to render: the map, or the swimlane of `row`. */
export type Page = { kind: "map" | "row"; row?: number; out: string };

/** Renders one page into the staging directory, with no lease of its own. */
export type PageRenderer = (page: Page) => void;

/** The inputs of rendering every page: the staging directory, the rows, the rows already in place and the renderer. */
export type RenderAllInput = { staging: string; rows: number[]; held: Set<number>; render: PageRenderer };

/** A page that was rendered into the staging directory: its file, its label and whether it is still in place. */
export type RenderedPage = { file: string; label: string; held: boolean };

/** A page to render, with its file, its label and its page. */
export type PageToRender = { file: string; label: string; page: Page };

/** The inputs of one page's outcome: the page, the rows in place and the renderer. */
export type RenderOutcomeInput = { page: Page; held: Set<number>; render: PageRenderer };

/** The outcome of one page: whether it is still in place, and why it failed when it did. */
export type RenderOutcome = { held: boolean; failure: string | null };
