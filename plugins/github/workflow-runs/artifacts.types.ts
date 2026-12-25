import type { AsyncGh } from "../index.types.ts";

/** What this touches beside `gh`: a directory to download into, a file's read, and the removal of the directory. A test gives its own. */
export type ArtifactFiles = Readonly<{
  makeDirectory: () => Promise<string>;
  readFile: (path: string) => Promise<string | null>;
  removeDirectory: (path: string) => Promise<void>;
}>;

/** The artifact to read and the file in it: `repository` (`owner/name`) holds `artifactName`, and `fileName` is the file the board reads of it. */
export type ArtifactAsk = Readonly<{ repository: string; artifactName: string; fileName: string }>;

/** What a read answers: the file's text and when GitHub created the artifact it came from (an ISO time). */
export type ArtifactRead = Readonly<{ text: string; createdAt: string }>;

/** What a read is made with: the `gh` that lists and downloads, and the `files` the download goes to. */
export type ArtifactSeams = Readonly<{ gh: AsyncGh; files: ArtifactFiles }>;

/** An artifact to download: the run that made it, and when GitHub created it. */
export type RunArtifact = Readonly<{ runId: number; createdAt: string }>;

/** An artifact of an ask, with the run that made it. */
export type AskedRun = Readonly<{ ask: ArtifactAsk; artifact: RunArtifact }>;

/** The artifact to download: the `ask` it answers, the `artifact` to fetch, and the `directory` it is downloaded into. */
export type ArtifactDownload = Readonly<{ ask: ArtifactAsk; artifact: RunArtifact; directory: string }>;

/** An unexpired artifact of the listing: its {@link RunArtifact} facts, its own id, its creation time in ms, and the branch of its run, which is `sameRepository` when the run's head is the repository itself and not a fork. */
export type Candidate = RunArtifact & Readonly<{ id: number; at: number; branch: string; sameRepository: boolean }>;

/** An artifact of the listing that the reader is asked about. */
export type AskedCandidate = Readonly<{ ask: ArtifactAsk; artifact: Candidate }>;

/** What a download of an artifact holds: the text of the file asked for, or null for an artifact with no usable file. */
export type Downloaded = Readonly<{ text: string | null }>;

/** What a reader keeps: what each artifact of an ask held, by the ask and then the artifact's id. */
export type Kept = Map<string, Map<number, Downloaded>>;

/** The reads of the trusted artifacts of an ask, with the artifacts `known` from earlier reads of it. */
export type ReadEachInput = Readonly<{ ask: ArtifactAsk; artifacts: readonly Candidate[]; known: Map<number, Downloaded> }>;

/** The unexpired artifacts listed for an ask, and of them the trusted ones to read. */
export type RecentArtifacts = Readonly<{ listed: readonly Candidate[]; trusted: readonly Candidate[] }>;

/** The read of every recent artifact of an `ask`'s name: newest first, empty for none, null for "could not ask". */
export type ArtifactFilesReader = (ask: ArtifactAsk) => Promise<readonly ArtifactRead[] | null>;

/** The fields of an artifact's run that the board reads: its id, its branch and whether its head is the repository itself. */
export type RunFields = Pick<Candidate, "runId" | "branch" | "sameRepository">;

/** The files a test gives a read: the directory made, the files read and the directories removed, by path. */
export type MemoryArtifactFiles = ArtifactFiles & { made: string[]; removed: string[]; read: string[] };

/** A `gh` that records each call it is asked, and the calls made so far. */
export type RecordedGh = { gh: AsyncGh; calls: string[][] };
