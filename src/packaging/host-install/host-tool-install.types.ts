import type { GitRunner } from "../../row-reachability.types.ts";

/** A call a test expects to refuse; the refusal it throws is what the test inspects. */
export type RefusableCall = () => unknown;

/** The widgets and gadgets checkouts and the tool folder that one test declares under a temporary root. */
export type ProjectDirectories = { widgets: string; gadgets: string; tool: string };

/** What `withUpstreamAndClones` hands its test body: an upstream runner, a commit helper, both clone paths and the runner factory. */
export type UpstreamClones = {
  upstream: GitRunner;
  commit: (name: string) => string;
  tool: string;
  project: string;
  at: (directory: string) => GitRunner;
};

/** The test body that `withProjects` runs, given the two checkouts and the tool folder. */
export type ProjectsBody<T> = (directories: ProjectDirectories) => T;

/** The test body that `withUpstreamAndClones` runs, given the upstream runner, the commit helper and both clones. */
export type UpstreamBody<T> = (context: UpstreamClones) => T;
