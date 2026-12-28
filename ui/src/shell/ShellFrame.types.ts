import type { ReactNode } from "react";

import type { Page } from "./routes.types.ts";

/** The padding and spacing of a page's main column: a list page, the run's, or Settings', as the boards have them. */
export type Layout = "list" | "detail" | "settings";

/** The props of the frame every page sits in: the page shown, the sidebar's middle section if the page gives one, and the page. */
export type ShellFrameProps = Readonly<{ page: Page; middle?: ReactNode; children: ReactNode }>;

/** The props of the sidebar part of the frame: the page shown, and the middle section if the page gives one. */
export type ShellSidebarProps = Readonly<{ page: Page; middle?: ReactNode }>;

/** The props of the main column of the frame: the page shown, and the page inside it. */
export type ShellMainProps = Readonly<{ page: Page; children: ReactNode }>;
