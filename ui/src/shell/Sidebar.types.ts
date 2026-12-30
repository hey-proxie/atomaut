import type { ReactNode } from "react";

import type { ViewConnection } from "../api/types.ts";
import type { Page } from "./routes.types.ts";
import type { ConnectionSwitcher } from "./ShellProvider/use-chosen-connection.types.ts";

/** The props of a nav link: where it goes, whether it is the current page, its icon, its label and what trails it. */
export type NavLinkProps = Readonly<{ href: string; current: boolean; icon: ReactNode; label: string; trailing?: ReactNode }>;

/** The props of the sidebar: the page shown, and the page's own middle section. */
export type SidebarProps = Readonly<{ page: Page; children?: ReactNode }>;

/** The props of the loop line's readings: the rolling figures and the warnings of the limits they pass. */
export type LoopReadingsProps = Readonly<{ details: readonly string[]; flags: readonly string[] }>;

/** The props of the instance's select: the connections, the one shown, and how to switch to another. */
export type ConnectionSelectProps = Readonly<{ connections: readonly ViewConnection[]; connection: ViewConnection | null; switchConnection: ConnectionSwitcher }>;
