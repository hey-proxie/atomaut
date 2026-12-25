import type { Refusal } from "./refusal.types.ts";

/** A publish mark's copy: the connector tool names a publish run may call. */
export type PublishMark = { connectors?: unknown };

/** A review mark's pull request, by its URL. */
export type PullMark = { url?: unknown };

/** The paths a write may not touch, and why the copy of them is not used when it is unreadable. */
export type ProtectedPaths = { paths: string[]; note?: string };

/** The paths a write may not touch, resolved as the disk resolves them. */
export type NamedPaths = { paths: string[] };

/** Reads the text of a file at a path. */
export type FileText = (path: string) => string;

/** The connector tool names this machine allows, and why some could not be read. */
export type ConnectorsRead = { connectors: readonly RegExp[]; note?: string };

/** This machine's refusals, and why some could not be read. */
export type RefusalsRead = { refusals: readonly Refusal[]; note?: string };
