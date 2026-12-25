/**
 * Types of `release-server-memory.ts`: a memory server as the folder it serves and the paths asked for, the request a server answers, and the UI build it is given.
 */

import type { publishUiAsset, startReleaseServer } from "../fixtures/release-server.ts";
import type { UiSource } from "./ui-asset.types.ts";

/** A memory server: its folder, and the paths it was asked for. */
export type Served = Readonly<{ root: string; asked: string[] }>;

/** A request to a memory server: the path asked for, and the file the body is copied to. */
export type ServedRequest = { path: string; file: string };

/** A UI build put on a memory server: the tarball, and the `.sha256` file that names its checksum. */
export type PublishedUiAsset = { tarball: string; checksum: string };

/** The programs and the server one world of the download contract runs on: `exec` for `curl` and `tar`, and the publish and serve that set the release up. */
export type DownloadWorld = { exec: UiSource["exec"]; publish: typeof publishUiAsset; serve: typeof startReleaseServer };
