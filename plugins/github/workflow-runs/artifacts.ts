// @ts-check
/**
 * One file of a repository's workflow artifacts of a name, as the board reads a project's `board-reading`: of the newest one ({@link readArtifactFile}, contract 4.8, A11-548), or of every recent one ({@link createArtifactFilesReader},
 * contract 5.3, HEY-388). Listed with `gh api repos/<repository>/actions/artifacts?name=<name>&per_page=<n>` and downloaded with `gh run download <run id> --repo <repository> -n <name> -D <directory>` through the plugin's own `gh`,
 * so this stays the one place a call to GitHub is made on ticket mode's behalf. Each download goes to a directory of its own in the machine's temporary directory, which is removed whether or not the file was read.
 *
 * ONLY A RUN OF THE REPOSITORY'S OWN DEFAULT BRANCH IS TRUSTED: a pull request's workflow can upload an artifact of the same name, and its text would be told to the chairman as the reading (and its period could shadow the real
 * one). The artifact's run must be on the default branch (`gh api repos/<repository>`'s `default_branch`) of the repository itself, not a fork's branch of the same name.
 *
 * NULL IS NEVER AN ERROR. Of the newest artifact it is "nothing to read": no unexpired artifact of that name, no such file in it, a refused `gh`, an answer that does not parse, and a file that is not a plain file under
 * {@link MAX_FILE_BYTES} are all null. Of every recent one it is "could not ask" (a refused listing or default branch), and "nothing to read" is an empty list. The board treats a week with no artifact as no reading (the
 * workflow's own red run is the signal).
 */
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AsyncGh } from "../index.types.ts";

/** How many of the newest artifacts of the name are listed: the newest unexpired one is among the first few, since a project keeps few. */
export const ARTIFACTS_LISTED = 5;
/** How many artifacts of the name are listed to find the recent ones: GitHub's largest page, so that artifacts that are not trusted do not crowd out the ones that are. */
export const ARTIFACTS_SEARCHED = 100;
/** The most artifacts a read of every recent one answers: about two weeks of what a project that publishes four readings on a Monday makes. */
export const ARTIFACTS_READ = 20;
/** The most bytes of a file that are read: a reading is at most a few thousand characters, so a file past this is not one. */
export const MAX_FILE_BYTES = 64 * 1024;
/** The names a download is asked for: one path segment of letters, digits, `.`, `_` and `-`, so a name cannot reach another path or another flag. */
const SAFE_NAME = /^[\w][\w.-]*$/;
const DIRECTORY_PREFIX = "agent-org-artifact-";

/** What this touches beside `gh`: a directory to download into, a file's read, and the removal of the directory. A test gives its own. */
export type ArtifactFiles = Readonly<{
  makeDirectory: () => Promise<string>;
  readFile: (path: string) => Promise<string | null>;
  removeDirectory: (path: string) => Promise<void>;
}>;

/** The real files: a directory under the machine's temporary directory, a plain file read whole when it is small, and the directory removed with what it holds. */
export const realArtifactFiles: ArtifactFiles = {
  makeDirectory: () => mkdtemp(join(tmpdir(), DIRECTORY_PREFIX)),
  readFile: async (path) => {
    const found = await lstat(path).catch(() => null);
    return found !== null && found.isFile() && found.size <= MAX_FILE_BYTES ? readFile(path, "utf8") : null;
  },
  removeDirectory: (path) => rm(path, { recursive: true, force: true }),
};

/** The artifact to read and the file in it: `repository` (`owner/name`) holds `artifactName`, and `fileName` is the file the board reads of it. */
export type ArtifactAsk = Readonly<{ repository: string; artifactName: string; fileName: string }>;

/** What a read answers: the file's text and when GitHub created the artifact it came from (an ISO time). */
export type ArtifactRead = Readonly<{ text: string; createdAt: string }>;

/** What a read is made with: the `gh` that lists and downloads, and the `files` the download goes to. */
type Seams = Readonly<{ gh: AsyncGh; files: ArtifactFiles }>;

/** The artifact to download: the `ask` it answers, the `artifact` to fetch, and the `directory` it is downloaded into. */
type Download = Readonly<{ ask: ArtifactAsk; artifact: RunArtifact; directory: string }>;

/** An artifact to download: the run that made it, and when GitHub created it. */
type RunArtifact = Readonly<{ runId: number; createdAt: string }>;

/** An unexpired artifact of the listing: its {@link RunArtifact} facts, its own id, its creation time in ms, and the branch of its run, which is `sameRepository` when the run's head is the repository itself and not a fork. */
type Candidate = RunArtifact & Readonly<{ id: number; at: number; branch: string; sameRepository: boolean }>;

/** What a download of an artifact holds: the text of the file asked for, or null for an artifact with no usable file. */
type Downloaded = Readonly<{ text: string | null }>;

/** What a reader keeps: what each artifact of an ask held, by the ask and then the artifact's id. */
type Kept = Map<string, Map<number, Downloaded>>;

/** The read of every recent artifact of an `ask`'s name: newest first, empty for none, null for "could not ask". */
export type ArtifactFilesReader = (ask: ArtifactAsk) => Promise<readonly ArtifactRead[] | null>;

/**
 * `ask`'s file of the newest unexpired artifact of its name, with the time that artifact was created, or null for "nothing to read". `gh` lists and downloads; `files` is where the download goes. A name that is not a plain path
 * segment is null without a call.
 */
export async function readArtifactFile(ask: ArtifactAsk, gh: AsyncGh, files: ArtifactFiles = realArtifactFiles): Promise<ArtifactRead | null> {
  if (!isSafe(ask)) return null;
  const artifact = await newestOf(ask, gh);
  if (artifact === null) return null;
  const downloaded = await download({ ask, artifact }, { gh, files });
  return downloaded === null ? null : readOf(artifact, downloaded);
}

/**
 * A reader of `ask`'s file in each of the newest {@link ARTIFACTS_READ} trusted artifacts of its name, newest first. An artifact does not change once uploaded, so the reader keeps what it downloaded and downloads each once; a
 * refused download is left out and tried again at the next read. One reader is made for each code host, and what it keeps lasts as long as the process. `gh` and `files` are as {@link readArtifactFile}'s.
 */
export function createArtifactFilesReader(gh: AsyncGh, files: ArtifactFiles = realArtifactFiles): ArtifactFilesReader {
  const kept: Kept = new Map();
  return async (ask) => {
    if (!isSafe(ask)) return null;
    const recent = await recentOf(ask, gh);
    if (recent === null) return null;
    return readEach({ ask, artifacts: recent.trusted, known: knownOf(kept, ask, recent.listed) }, { gh, files });
  };
}

/** Whether the `artifactName` and `fileName` of an ask are both plain path segments. PURE. */
const isSafe = ({ artifactName, fileName }: ArtifactAsk): boolean => SAFE_NAME.test(artifactName) && SAFE_NAME.test(fileName);

/** What is `kept` of the artifacts of `ask`, by artifact id, without those no longer among the `listed` ones. */
function knownOf(kept: Kept, ask: ArtifactAsk, listed: readonly Candidate[]): Map<number, Downloaded> {
  const key = JSON.stringify([ask.repository, ask.artifactName, ask.fileName]);
  const ids = new Set(listed.map((artifact) => artifact.id));
  const known = new Map([...(kept.get(key) ?? [])].filter(([id]) => ids.has(id)));
  kept.set(key, known);
  return known;
}

/** The reads of the `artifacts` of `ask`, in their order: each from what is `known` of it, else downloaded through `seams` and then kept there. */
async function readEach({ ask, artifacts, known }: Readonly<{ ask: ArtifactAsk; artifacts: readonly Candidate[]; known: Map<number, Downloaded> }>, seams: Seams): Promise<ArtifactRead[]> {
  const reads: ArtifactRead[] = [];
  for (const artifact of artifacts) {
    const read = await readKept({ ask, artifact }, known, seams);
    if (read !== null) reads.push(read);
  }
  return reads;
}

/** The read of the `artifact` of `ask` from what is `known` of it, else downloaded through `seams` and kept there; null for no file or a refused download, which is not kept. */
async function readKept({ ask, artifact }: Readonly<{ ask: ArtifactAsk; artifact: Candidate }>, known: Map<number, Downloaded>, seams: Seams): Promise<ArtifactRead | null> {
  const downloaded = known.get(artifact.id) ?? await download({ ask, artifact }, seams);
  if (downloaded === null) return null;
  known.set(artifact.id, downloaded);
  return readOf(artifact, downloaded);
}

/** The newest unexpired artifact of `ask` that a run of the default branch of the repository made, or null: `gh` lists the artifacts and, when some are unexpired, names the default branch. */
async function newestOf(ask: ArtifactAsk, gh: AsyncGh): Promise<RunArtifact | null> {
  const candidates = await listedOf(ask, ARTIFACTS_LISTED, gh) ?? [];
  if (candidates.length === 0) return null;
  return trustedOf(candidates, await defaultBranchOf(ask.repository, gh))[0] ?? null;
}

/** The unexpired artifacts listed for `ask` and, of them, the ones to read: the trusted ones, one for each run since a download names a run, at most {@link ARTIFACTS_READ}. Null when `gh` could not list them or name the default branch. */
async function recentOf(ask: ArtifactAsk, gh: AsyncGh): Promise<Readonly<{ listed: readonly Candidate[]; trusted: readonly Candidate[] }> | null> {
  const listed = await listedOf(ask, ARTIFACTS_SEARCHED, gh);
  if (listed === null) return null;
  if (listed.length === 0) return { listed, trusted: [] };
  const branch = await defaultBranchOf(ask.repository, gh);
  return branch === "" ? null : { listed, trusted: newestOfEachRun(trustedOf(listed, branch)).slice(0, ARTIFACTS_READ) };
}

/** The first of `artifacts` of each run, in their order. PURE. */
const newestOfEachRun = (artifacts: readonly Candidate[]): Candidate[] => artifacts.filter((artifact, at) => artifacts.findIndex((each) => each.runId === artifact.runId) === at);

/** The unexpired ones of the newest `perPage` artifacts of `ask`'s name, or null when `gh` refuses or does not print a listing. */
const listedOf = (ask: ArtifactAsk, perPage: number, gh: AsyncGh): Promise<Candidate[] | null> => gh(artifactListArgs(ask.repository, ask.artifactName, perPage)).then(candidatesIn).catch(() => null);

/** The default branch of `repository` as `gh` names it, or empty when it cannot be read. */
const defaultBranchOf = (repository: string, gh: AsyncGh): Promise<string> => gh(defaultBranchArgs(repository)).then((text) => text.trim()).catch(() => "");

/** The `gh` arguments that read the default branch of `repository`. */
export const defaultBranchArgs = (repository: string): string[] => ["api", `repos/${repository}`, "--jq", ".default_branch"];

/** The `gh` arguments that list the newest `perPage` artifacts named `artifactName` of `repository`. */
export const artifactListArgs = (repository: string, artifactName: string, perPage: number = ARTIFACTS_LISTED): string[] =>
  ["api", `repos/${repository}/actions/artifacts?name=${encodeURIComponent(artifactName)}&per_page=${perPage}`];

/** The `gh` arguments that download the `artifact` of `ask` into `directory`. */
export const artifactDownloadArgs = ({ ask, artifact, directory }: Download): string[] =>
  ["run", "download", String(artifact.runId), "--repo", ask.repository, "-n", ask.artifactName, "-D", directory];

/** Download the `artifact` of `ask` into a directory of its own made through `seams`, read the file, and remove the directory whether or not the file was read. Null when the directory cannot be made, or the download or the read is refused. */
async function download({ ask, artifact }: Readonly<{ ask: ArtifactAsk; artifact: RunArtifact }>, seams: Seams): Promise<Downloaded | null> {
  const directory = await seams.files.makeDirectory().catch(() => null);
  if (directory === null) return null;
  return readFrom({ ask, artifact, directory }, seams).finally(() => seams.files.removeDirectory(directory).catch(() => undefined));
}

/** The file of `target` after `seams`' `gh` has downloaded the artifact, or null when the download is refused. */
async function readFrom(target: Download, seams: Seams): Promise<Downloaded | null> {
  try {
    await seams.gh(artifactDownloadArgs(target));
    return { text: await seams.files.readFile(join(target.directory, target.ask.fileName)) };
  } catch {
    return null;
  }
}

/** The read of the `text` that was downloaded, dated from the `artifact`; null for no file. PURE. */
const readOf = (artifact: RunArtifact, { text }: Downloaded): ArtifactRead | null => (text === null ? null : { text, createdAt: artifact.createdAt });

/** The unexpired artifacts `text` lists, as `gh api` printed the listing: null when it is not a listing. */
function candidatesIn(text: string): Candidate[] | null {
  const listed: unknown = JSON.parse(text)?.artifacts;
  return Array.isArray(listed) ? listed.map(candidateOf).filter((candidate): candidate is Candidate => candidate !== null) : null;
}

/** Those of `candidates` whose run is on `branch` of the repository itself, newest first by time, however GitHub listed them; none when `branch` is empty. PURE. */
function trustedOf(candidates: readonly Candidate[], branch: string): Candidate[] {
  const trusted = candidates.filter((candidate) => branch !== "" && candidate.branch === branch && candidate.sameRepository);
  return [...trusted].sort((first, second) => second.at - first.at);
}

/** One `artifact` of GitHub's list as the board reads it, or null for one that has expired, or lacks its id, the run that made it, its branch or its creation time. */
function candidateOf(artifact: unknown): Candidate | null {
  if (typeof artifact !== "object" || artifact === null) return null;
  const { id, expired, created_at: created, workflow_run: run } = artifact as Record<string, unknown>;
  const at = typeof created === "string" ? Date.parse(created) : Number.NaN;
  const found = typeof run === "object" && run !== null ? runOf(run as Record<string, unknown>) : null;
  if (expired !== false || typeof id !== "number") return null;
  return found !== null && !Number.isNaN(at) ? { ...found, id, createdAt: created as string, at } : null;
}

/** The run, `fields` of an artifact's `workflow_run`, as its id, its branch and whether its head is the repository itself; null when it names no id or branch. */
function runOf(fields: Record<string, unknown>): Pick<Candidate, "runId" | "branch" | "sameRepository"> | null {
  const { id, head_branch: branch, repository_id: repositoryId, head_repository_id: headId } = fields;
  if (typeof id !== "number" || typeof branch !== "string") return null;
  return { runId: id, branch, sameRepository: typeof repositoryId === "number" && repositoryId === headId };
}
