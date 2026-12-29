/** What a lint run needs: the repository, the ESLint to run, what to lint, and anything else to pass ESLint. */
export interface LintRun {
  root: string;
  eslintEntry: string;
  targets: readonly string[];
  extraArgs?: readonly string[];
  output?: "terminal" | "captured";
  env?: NodeJS.ProcessEnv;
  /** Lint in one process, although no limit on the command says to (HEY-573). */
  isOneProcess?: boolean;
}

/** How a lint run ended: ESLint's exit status, and what it printed when the run asked for it to be captured instead of shown. */
export interface LintResult {
  status: number;
  output: string;
}

/** The version an installed package's manifest gives, when it gives one. */
export type InstalledManifest = { version?: string };

/** The dependency tables of the checkout's manifest, as far as the cache key reads them. */
export type DeclaredManifest = { dependencies?: object; devDependencies?: object };
