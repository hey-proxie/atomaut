import type { Env as Environment } from "../paths.types.ts";

/** The seams of bun's install: the machine's home, environment, platform and CPU, and the fetch and write that put bun there. */
export type BunDependencies = Readonly<{
  home: string;
  env: Environment;
  platform: NodeJS.Platform;
  arch: string;
  exists: (path: string) => boolean;
  /** The body at `url`, following redirects. */
  download: (url: string) => Promise<Buffer>;
  /** Write an executable file, mode 755. */
  writeExecutable: (path: string, data: Buffer) => void;
}>;

/** Where ensureBun found or installed bun: its path, and whether this call installed it. */
export type BunInstall = { path: string; installed: boolean };

/** What the zip's directory says of one entry, and where the directory's next record starts. */
export type DirectoryRecord = Readonly<{ entry: string; method: number; crc: number; size: number; local: number; next: number }>;

/** One entry of a zip a test writes: its local record and its directory record. */
export type ZipMember = { local: Buffer; central: Buffer };

/** How a test zip's members are written: `store` leaves each one uncompressed instead of deflated. */
export type ZipWriteOptions = { store?: boolean };

/** How one zip member is written: `store` leaves it uncompressed, and `offset` is where its local record starts. */
export type ZipMemberOptions = { store: boolean; offset: number };

/** A test's fake bun seams, with the downloads they were asked for. */
export type BunDownloadProbe = { deps: BunDependencies; asked: string[] };

/** Whether a file is there at a path. */
export type PathCheck = (path: string) => boolean;
