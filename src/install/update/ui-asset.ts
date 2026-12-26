// @ts-check
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isReleaseTag } from "../../lib/versions/release-tag.ts";
import { UI_BUILD_DIR } from "../../ticket-mode/ui-server/ui-build.ts";
import type { ProgramFailure } from "./index.types.ts";
import type { Answer, AssetDownload, BuildPlacement, FailedProgram, FetchJob, FetchStep, FileDownload, ManifestMarker, TarballUnpack, UiAttached, UiBuildRequest, UiSource, UiStep } from "./ui-asset.types.ts";

/** The tarball a release carries for `tag`, and the name `scripts/ui-asset.ts` writes it under (a test holds the two together). */
export const uiAssetName = (tag: string): string => `atomaut-ui-${tag}.tar.gz`;

/** Longer than a slow link needs for a build of a few megabytes, and inside what an update run waits for. */
const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Whether `folder` holds its UI build: `ui-build/index.html`, the file A11-190 counts a build by. */
export const hasUiBuild = (folder: string): boolean => existsSync(join(folder, UI_BUILD_DIR, "index.html"));

/**
 * The address releases' downloads start at: `ATOMAUT_RELEASES_URL` when it is set, else the one GitHub gives a repository (`https://github.com/<owner>/<repo>[.git]`, `git@github.com:<owner>/<repo>.git` or
 * `ssh://git@github.com/<owner>/<repo>.git`). Null for any other repository. `install.sh`'s `releases_url` is the same rule.
 * @param repositoryUrl the repository's URL as git records it, or null when there is none
 * @param environment the environment, where `ATOMAUT_RELEASES_URL` may name the address instead
 */
export function releasesUrl(repositoryUrl: string | null, environment: Readonly<Record<string, string | undefined>>): string | null {
  const override = environment.ATOMAUT_RELEASES_URL?.replace(/\/+$/, "") ?? "";
  if (override !== "") return override;
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec((repositoryUrl ?? "").trim());
  return match === null ? null : `https://github.com/${match[1]}/releases/download`;
}

const lastLine = (text: string): string => text.split("\n").map((line) => line.trim()).findLast((line) => line !== "") ?? "no output";

const sha256 = (file: string): string => createHash("sha256").update(readFileSync(file)).digest("hex");

/**
 * Whether `tag`'s UI build is attached (A11-284). The probe is a GET of the `.sha256`, which `release.yml` uploads after the tarball, so a checksum that answers 200 has its tarball. It is fetched to
 * `/dev/null` through the same `curl` as the download; a HEAD is not used, because GitHub redirects an asset to a signed CDN address that does not answer one reliably. Only a 404 is `not-yet`:
 * a failure of any other kind is `unknown`, so a broken network is never taken for a release that does not exist yet.
 * @param source where releases are fetched from, and how `curl` is run
 * @param tag the release whose build is looked for
 */
export function uiBuildAttached(source: UiSource, tag: string): UiAttached {
  const releases = source.releases();
  if (releases === null) return "unknown";
  const { status } = download(source, `${releases}/${tag}/${uiAssetName(tag)}.sha256`, "/dev/null");
  if (status === 200) return "attached";
  return status === 404 ? "not-yet" : "unknown";
}

/**
 * GET `url` into `file`, following redirects (GitHub serves an asset from a CDN), retrying what curl calls transient.
 * @param source where the download runs, and how `curl` is run
 * @param url the address to GET
 * @param file where the body is written
 */
function download(source: UiSource, url: string, file: string): Answer {
  try {
    const printed = source.exec("curl", ["-sSL", "--retry", "3", "-o", file, "-w", "%{http_code}", url], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: DOWNLOAD_TIMEOUT_MS });
    return { status: Number(String(printed).trim()) };
  } catch (error) {
    const failure = error as FailedProgram;
    return { status: null, why: lastLine(String(failure.stderr || failure.message || error)) };
  }
}

const failedAt = (step: FetchStep, error: string): UiStep => ({ state: "failed", reason: `UI build ${step} failed: ${error}` });

/** How many regular files `directory` holds, at any depth. */
const countFiles = (directory: string): number => readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;

/**
 * Give the version folder `folder`, named `name`, the UI build its release ships, when it should have one and does not. A folder of a release before the marker, or one that has its build, is left alone
 * with no network call. The main channel's folder has no Release to fetch from, so it says so and succeeds: `doctor` fails on it until a release is installed.
 * Every outcome says what it did, since an update log with no UI line could not tell a build in place from a step that never ran.
 * @param version the version folder to give its build, and what it is called
 * @param version.folder the version folder that should hold the build
 * @param version.name the release tag the folder is named for
 * @param version.source where releases are fetched from, and how they are run
 */
export function ensureUiBuild({ folder, name, source }: UiBuildRequest): UiStep {
  if (!doesDeclareUiBuild(folder)) return { state: "ok" };
  if (hasUiBuild(folder)) return { state: "ok", said: `the UI build of ${name} is in place` };
  if (!isReleaseTag(name)) return { state: "ok", said: `${name} is not a release, so it has no UI build to fetch; / shows the missing-build page until a release is installed` };
  return fetchUiBuild(source, folder, name);
}

/**
 * Fetch `tag`'s UI build into `folder/ui-build/`: its checksum and tarball downloaded, the tarball verified against the checksum, unpacked beside its place and renamed into it. Anything else is a
 * failure that names its step and leaves `folder` as it was. `folder` is the version folder, or its `.partial` while it is still being built.
 * CI builds the UI into each release, so a machine never runs the UI's toolchain.
 * @param source where releases are fetched from, and how they are run
 * @param folder the version folder, or its `.partial` while it is still being built
 * @param tag the release whose build is fetched
 */
function fetchUiBuild(source: UiSource, folder: string, tag: string): UiStep {
  const releases = source.releases();
  if (releases === null) return failedAt("download", `this install's repository is not a GitHub URL, so the build of ${tag} cannot be fetched: set ATOMAUT_RELEASES_URL to where its releases are downloaded from`);
  return fetchStaged(source, { releases, folder, tag });
}

function fetchStaged(source: UiSource, wanted: Pick<FetchJob, "releases" | "folder" | "tag">): UiStep {
  const id = `${process.pid}-${randomBytes(4).toString("hex")}`;
  const job: FetchJob = { ...wanted, id, staging: `${wanted.folder}.ui.${id}.partial`, unpacked: join(wanted.folder, `${UI_BUILD_DIR}.${id}.partial`) };
  try {
    removeLeftovers(job);
    return installFetched(source, job);
  } catch (error) {
    return failedAt("stage", lastLine(String((error as Error).message)));
  } finally {
    removeLeftovers(job);
  }
}

/**
 * Best effort: a cleanup that fails must not hide the step that failed, and `pruneVersions` removes a `.partial` folder a kill leaves.
 * @param job the fetch whose two places are removed
 * @param job.staging the download's place
 * @param job.unpacked the build's place before it is renamed into place
 */
function removeLeftovers({ staging, unpacked }: FetchJob): void {
  for (const leftover of [staging, unpacked]) {
    try {
      rmSync(leftover, { recursive: true, force: true });
    } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // left for the next fetch, and for `pruneVersions`
    }
  }
}

function installFetched(source: UiSource, job: FetchJob): UiStep {
  mkdirSync(job.staging, { recursive: true });
  return stageBuild(source, job) ?? placeBuild(job);
}

function stageBuild(source: UiSource, { releases, tag, staging, unpacked }: FetchJob): UiStep | null {
  const missing = downloadAsset(source, { releases, tag, staging });
  if (missing !== null) return failedAt("download", missing);
  const tarball = join(staging, uiAssetName(tag));
  if (!isMatchingChecksum(tarball, `${tarball}.sha256`)) return failedAt("checksum", `${uiAssetName(tag)} did not match its checksum, so it was not installed`);
  const unusable = unpack(source, { tarball, unpacked });
  return unusable === null ? null : failedAt("unpack", unusable);
}

function placeBuild({ folder, tag, unpacked, id }: FetchJob): UiStep {
  const files = countFiles(unpacked);
  const unplaced = place(folder, unpacked, id);
  if (unplaced !== null) return failedAt("rename", unplaced);
  return { state: "ok", said: `✓ UI build for ${tag} installed (${files} files)` };
}

/**
 * Whether the checksum file's first word is the tarball's SHA-256. A file that holds no digest is a mismatch.
 * @param tarball the downloaded tarball to hash
 * @param checksum the `.sha256` file that holds the expected digest
 */
function isMatchingChecksum(tarball: string, checksum: string): boolean {
  const want = readFileSync(checksum, "utf8").trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "";
  return /^[0-9a-f]{64}$/.test(want) && want === sha256(tarball);
}

/**
 * Download `tag`'s checksum and tarball into `staging`, and the reason when either is not there.
 * @param source where the downloads run, and how `curl` is run
 * @param request the release to download, and where to put it
 * @param request.releases the address releases are downloaded from
 * @param request.tag the release tag whose files are downloaded
 * @param request.staging the folder the files are downloaded into
 */
function downloadAsset(source: UiSource, { releases, tag, staging }: AssetDownload): string | null {
  for (const file of [`${uiAssetName(tag)}.sha256`, uiAssetName(tag)]) {
    const missing = downloadFile(source, tag, { url: `${releases}/${tag}/${file}`, to: join(staging, file) });
    if (missing !== null) return missing;
  }
  return null;
}

function downloadFile(source: UiSource, tag: string, { url, to }: FileDownload): string | null {
  const answer = download(source, url, to);
  return answer.status === 200 ? null : unavailable(tag, url, answer);
}

/**
 * The reason a file is not there to download: nothing attached yet for a 404, else the status or curl's own words.
 * @param tag the release tag the file belongs to
 * @param url the address that was asked
 * @param answer the HTTP status, or why there is none
 */
function unavailable(tag: string, url: string, answer: Answer): string {
  if (answer.status === 404) return `${tag} has not attached its UI build yet (CI attaches it a few minutes after the release), so it is not installed; the next update tries again`;
  return `${url} could not be downloaded (${answer.status === null ? answer.why : `HTTP ${answer.status}`})`;
}

/**
 * Unpack `tarball` into `unpacked`, and the reason when it does not leave a build there: `tar` failing (bsdtar's words as it prints them) or no `index.html`.
 * @param source where `tar` is run, and how
 * @param paths the tarball and the folder to unpack it into
 * @param paths.tarball the downloaded tarball
 * @param paths.unpacked the folder the build is unpacked into
 */
function unpack(source: UiSource, { tarball, unpacked }: TarballUnpack): string | null {
  const refused = untar(source, { tarball, unpacked });
  if (refused !== null) return refused;
  return existsSync(join(unpacked, "index.html")) ? null : "the tarball holds no index.html, so it is not a build of the board UI";
}

function untar(source: UiSource, { tarball, unpacked }: TarballUnpack): string | null {
  try {
    extractInto(source, { tarball, unpacked });
    return null;
  } catch (error) {
    return `tar could not unpack it (${lastLine(String((error as ProgramFailure).stderr || (error as Error).message))})`;
  }
}

/**
 * Unpacks with only the short options bsdtar (macOS) and GNU tar share, since a GNU-only long option fails on a Mac.
 * @param source where `tar` is run, and how
 * @param paths the tarball and the folder to unpack it into
 * @param paths.tarball the downloaded tarball
 * @param paths.unpacked the folder the build is unpacked into
 */
function extractInto(source: UiSource, { tarball, unpacked }: TarballUnpack): void {
  mkdirSync(unpacked, { recursive: true });
  source.exec("tar", ["-xzf", tarball, "-C", unpacked], { stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * Rename `unpacked` into `folder/ui-build`, and the reason when the filesystem refuses. A whole build already there (another fetch placed it meanwhile) is kept and `unpacked` is left for the caller's
 * cleanup; a broken one is moved aside first and removed only once the new one is in place, so `folder` is never left without a build that it had.
 * The board looks `ui-build/` up on every request, so a build placed here is served with no restart.
 * @param folder the version folder that gains the build
 * @param unpacked the build, unpacked beside its place
 * @param id this fetch's id, which names the folder the broken build is moved aside to
 */
function place(folder: string, unpacked: string, id: string): string | null {
  const target = join(folder, UI_BUILD_DIR);
  if (hasUiBuild(folder)) return null;
  const aside = join(folder, `${UI_BUILD_DIR}.${id}.old`);
  const refused = renameIntoPlace(unpacked, { target, aside });
  if (refused !== null) return refused;
  rmSync(aside, { recursive: true, force: true });
  return null;
}

function renameIntoPlace(unpacked: string, placement: BuildPlacement): string | null {
  try {
    moveAsideAndRename(unpacked, placement);
    return null;
  } catch (error) {
    if (!existsSync(placement.target) && existsSync(placement.aside)) renameSync(placement.aside, placement.target);
    return `it could not be moved into ${placement.target} (${lastLine(String((error as Error).message))})`;
  }
}

function moveAsideAndRename(unpacked: string, { target, aside }: BuildPlacement): void {
  if (existsSync(target)) renameSync(target, aside);
  renameSync(unpacked, target);
}

/**
 * Whether the release unpacked in `folder` ships a UI build: its `package.json` says `atomaut.shipsUiBuild` is true. A release before the marker has none and makes no network call, and `doctor` reads the same marker to know whether a build is missing.
 * @param folder the version folder whose `package.json` is read
 */
export function doesDeclareUiBuild(folder: string): boolean {
  try {
    return doesDeclareUiBuildIn(readFileSync(join(folder, "package.json"), "utf8"));
  } catch {
    return false;
  }
}

/** Whether the `package.json` text `manifest` says `atomaut.shipsUiBuild` is true. Text that is not a manifest declares nothing. */
export function doesDeclareUiBuildIn(manifest: string): boolean {
  try {
    return (JSON.parse(manifest) as ManifestMarker).atomaut?.shipsUiBuild === true;
  } catch {
    return false;
  }
}
