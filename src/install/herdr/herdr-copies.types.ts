/** One installation folder, `<plugin>/<generation>`, under the plugin folder it is in (`devswha.ovis`). */
export type HerdrCopy = Readonly<{ path: string; plugin: string }>;

/**
 * What herdr's installations folder holds: the folder, the copies herdr would free, how many folders it never frees, and the size of the copies (null when it could not be measured).
 * An installation with no `.in-use` file is `untracked`: herdr's cleanup skips it, so it is not in `left`.
 */
export type HerdrCopies = Readonly<{ dir: string; left: readonly HerdrCopy[]; untracked: number; bytes: number | null; unreadable: readonly Unreadable[] }>;

/** A folder that exists but could not be read (`why` is the error code, such as `EACCES`), so what is in it is not known. */
export type Unreadable = Readonly<{ path: string; why: string }>;

/** What listing a folder found: its folders, nothing there at all, or something there that could not be read. */
export type Folders = Readonly<{ kind: "folders"; names: readonly string[] }> | Readonly<{ kind: "absent" }> | Readonly<{ kind: "unreadable"; why: string }>;

/** What reading the installations asks of the machine. A test builds a real tree and passes the defaults, or stands in for the disk usage. */
export type HerdrCopiesDependencies = Readonly<{
  /** The folders directly in a path. A path that is not there, or is not a folder, is `absent`; one that is there and cannot be read is `unreadable`, never taken for empty. */
  folders: (path: string) => Folders;
  exists: (path: string) => boolean;
  /** The canonical path, or null when nothing is there. */
  realpath: (path: string) => string | null;
  /** The bytes the folders take, or null when that could not be read in time. */
  usage: (paths: readonly string[]) => number | null;
}>;

/** The installations under a folder, and the plugin folders among them that could not be read. */
export type Found = Readonly<{ dir: string; installations: HerdrCopy[]; unreadable: Unreadable[] }>;

/** The options of a test's installation: whether it has a `.in-use` lease file, and the plugin folder it is in. */
export type GenerationOptions = { inUse?: boolean; plugin?: string };
