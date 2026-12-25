/** The parts of a package manifest this check reads. */
export type PackageManifest = { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; engines?: { node?: string }; scripts?: Record<string, string> };

/** The node program a command line runs: its binary, its first non-flag argument and its `--import=` preload. */
export interface NodeProgram {
  binary: string;
  program: string | undefined;
  preload: string | undefined;
}

/** One shipped unit template line that runs node, with the unit's name. */
export interface NodeUnit extends NodeProgram {
  name: string;
  line: string;
}
