/**
 * Types of `ui-asset.ts`: where releases are fetched from and how a program runs, the steps and answers of a fetch, and the requests each step takes.
 */
import type { Exec } from "../tool-copy/tool-install.types.ts";

/** Where releases are fetched from, and how a program is run: `exec` runs `curl` and `tar`, and a test passes its own. */
export type UiSource = Readonly<{ releases: () => string | null; exec: Exec }>;

/** What fetching a build did: nothing to say, a line to say, or the reason the version must not become current. */
export type UiStep = Readonly<{ state: "ok"; said?: string }> | Readonly<{ state: "failed"; reason: string }>;

/** A download's answer: the HTTP status, or why there is none. */
export type Answer = Readonly<{ status: number }> | Readonly<{ status: null; why: string }>;

/** Whether a release has its UI build attached: it has (`attached`), CI has not got to it (`not-yet`, an HTTP 404), or the answer is not known (no releases address, no network, any other status). */
export type UiAttached = "attached" | "not-yet" | "unknown";

/** The steps of fetching a build, which a failure names (A11-266): a person reads which one broke, and the error that broke it. */
export type FetchStep = "stage" | "download" | "checksum" | "unpack" | "rename";

/** What a failed program throws: its standard error, and its message. */
export type FailedProgram = { stderr?: unknown; message?: string };

/** A version folder whose UI build is to be given: the folder, the release tag it is named for, and where its releases come from. */
export type UiBuildRequest = { folder: string; name: string; source: UiSource };

/**
 * One fetch of `tag`'s build into `folder`, and its two places of its own: `staging` for the download, `unpacked` for the build before it is renamed into place.
 * Each fetch has its own two places, so one fetch's cleanup cannot remove another's half-unpacked build.
 */
export type FetchJob = { releases: string; folder: string; tag: string; id: string; staging: string; unpacked: string };

/** The release to download: the address releases are downloaded from, its tag, and the folder the files go into. */
export type AssetDownload = { releases: string; tag: string; staging: string };

/** One file to download: its address, and the path it is written to. */
export type FileDownload = { url: string; to: string };

/** A tarball to unpack, and the folder it is unpacked into. */
export type TarballUnpack = { tarball: string; unpacked: string };

/** Where a build is placed: `target` is its `ui-build` folder, and `aside` is where a broken one is moved while the new one is renamed in. */
export type BuildPlacement = { target: string; aside: string };

/** The options of a test's set-up: whether its version folder declares a UI build. */
export type SetUpOptions = { shipsUiBuild?: boolean };

/** The options of a version folder a test makes: whether its `package.json` declares a UI build. */
export type VersionFolderOptions = { shipsUiBuild: boolean };

/** A failed step's reason, read when a test has a failed step to look at. */
export type FailureReason = { reason?: string };

/** The parts of a `package.json` that name a UI build: `atomaut.shipsUiBuild`, which is read as the marker it is. */
export type ManifestMarker = { atomaut?: { shipsUiBuild?: unknown } };
