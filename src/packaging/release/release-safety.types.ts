/** The parts of release.yml this test reads: its jobs by name. */
export interface Workflow { jobs: Record<string, unknown> }

/** The part of package.json this test reads: the version the release is for. */
export type PackageJsonVersion = { version: string };
