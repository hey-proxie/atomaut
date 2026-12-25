import { type PageName } from "./page-reports.ts";

/** The kind of a page draw. */
export type DrawKind = "first-load" | "navigation";

/** A page draw as it is reported. */
export type PageDraw = Readonly<{ page: PageName; kind: DrawKind; ms: number; skeleton: boolean }>;

/** A page draw as it is stored in the draws file. */
export type StoredDraw = PageDraw & Readonly<{ at: number }>;
