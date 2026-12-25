import type { Env as Environment } from "../paths.types.ts";

/** The seams of the herdr install on one machine: its home, environment, platform and CPU, and the download, file writes and version read it stands on. */
export type HerdrInstallDependencies = Readonly<{
  home: string;
  env: Environment;
  platform: NodeJS.Platform;
  arch: string;
  /** The body at `url`, following redirects; THROWS with the reason when it cannot be read. */
  download: (url: string) => Promise<Buffer>;
  /** Write an executable file, mode 755, making its directory. */
  writeExecutable: (path: string, data: Buffer) => void;
  /** Move `from` over `to`. */
  place: (from: string, to: string) => void;
  remove: (path: string) => void;
  /** What `<path> --version` prints, or null when the program cannot run. */
  versionOf: (path: string) => string | null;
}>;

/** Where the pinned herdr was put, and the version it prints. */
export type InstalledHerdr = { path: string; version: string };

/** The download URL and SHA-256 checksum of the pinned herdr build for one asset. */
export type PinnedEntry = { url: string; sha256: string };

/** The test's overrides of the install seams, plus the manifest text and what the binary prints. */
export type SetupOverrides = Partial<HerdrInstallDependencies> & { manifestText?: string; printed?: string | null };

/** A file the install wrote in a test: its path and its bytes. */
export type WrittenFile = { path: string; data: Buffer };

/** The options of a test's manifest: the pinned 0.9.3 entry to write, or null to leave it out. */
export type ManifestOptions = { pinned?: object | null };

/** A test's install run: its seams, and the URLs it downloaded. */
export type SetupRun = Readonly<{ deps: HerdrInstallDependencies; downloaded: string[] }>;
