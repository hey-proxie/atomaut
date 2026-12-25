/**
 * Types of `ui-build-fallback.test.ts`: a release source a test fetches from and stops, the body a test runs against a missing build, and the work the server defers.
 */
import type { UiSource } from "./ui-asset.types.ts";

/** A release source a test fetches from, and the server's stop, which a test calls when it ends. */
export type ReleaseSource = { ui: UiSource; stop: () => void };

/** Makes a release source, which a test may await. */
export type SourceMaker = () => Promise<ReleaseSource>;

/** The body a test runs against a version folder with its build missing, and the source it fetches from. */
export type MissingBuildBody = (folder: string, ui: UiSource) => void;

/** Work the server defers until after the request that asked for it. */
export type DeferredWork = () => void;
