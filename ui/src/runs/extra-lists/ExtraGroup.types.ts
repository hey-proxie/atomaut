import type { ReactNode } from "react";
/** The props of a group heading: its label. */
export type GroupHeadingProps = Readonly<{ label: string }>;

/** The props of an extra group: its label, how many rows it holds, and its rows. */
export type ExtraGroupProps = Readonly<{ label: string; count: number; children: ReactNode }>;
