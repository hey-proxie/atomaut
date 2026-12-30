/** What the launchd check touches outside itself, and what a program it runs answers. */
export type RunResult = Readonly<{ status: number; stdout: string; stderr: string }>;

/** What the check touches outside itself. `env` is added to the environment a child gets. */
export type CheckDependencies = Readonly<{
  run: (file: string, arguments_: readonly string[], environment?: Readonly<Record<string, string>>) => RunResult;
  /** The node that runs `src/bin.ts`. */
  node: string;
  uid: number;
  user: string;
  /** The user's home: launchd reads `<home>/Library/LaunchAgents/<label>.plist`. */
  home: string;
  /** This checkout. */
  root: string;
  /** A scratch folder of this run's own. */
  tempDir: string;
  copyTree: (from: string, to: string) => void;
  readFile: (path: string) => string | null;
  writeFile: (path: string, text: string) => void;
  say: (line: string) => void;
  /** Waits `ms` milliseconds. */
  pause: (ms: number) => void;
}>;
