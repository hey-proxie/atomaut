import type { CSSProperties, ReactNode } from "react";

/** The sizes a skeleton block comes in; each is a token in `styles/tokens.css`, so a layout is drawn from the boards' values and no other. */
export type SkeletonShape = "heading" | "heading-short" | "key" | "section-label" | "line" | "text" | "title" | "crumb" | "subtitle" | "count" | "pill" | "box" | "dot" | "avatar" | "banner" | "block" | "panel" | "side";

/** The props of the loading layout of a list in a panel: what is loading, and how many rows it draws. */
export type ListSkeletonProps = Readonly<{ label: string; rows?: number }>;

/** The props of one row of a list's loading layout: the width of its text block. */
export type SkeletonRowProps = Readonly<{ width: CSSProperties["width"] }>;

/** The props of a group of skeleton blocks: what is loading, its extra classes, and the blocks it holds. */
export type SkeletonProps = Readonly<{ label: string; className?: string; children: ReactNode }>;

/** The props of one shimmering block: its shape, and its width when the shape's own does not apply. */
export type SkeletonBlockProps = Readonly<{ shape?: SkeletonShape; width?: CSSProperties["width"] }>;

/** The props of the loading layout of one run: what is loading. */
export type DetailSkeletonProps = Readonly<{ label: string }>;

/** The props of the sidebar's loading layout: what is loading, and how many groups it draws. */
export type SidebarSkeletonProps = Readonly<{ label: string; groups?: number }>;

/** The props of one sidebar group's loading layout: whether it is the first group. */
export type SidebarGroupSkeletonProps = Readonly<{ first: boolean }>;
