import type { ChildRun } from "../../lib/stand-ins/canary-run-fixture.ts";
import type { Shell } from "./named-project-tree.test.support.ts";

/** The run that passes, made once for the cases that read it: its shell, and what the run said. */
export type PassingRun = { shell: Shell; result: ChildRun };

/** What a run's canary reports of the checkout it was served: where its declaration is. */
export type DeclaredCheckout = { declaration: string };

/** What a run reports of the clone it was served: the checkouts it names, its top-level directories, and whether it was served uncommitted files. */
export type ServedCheckout = { checkouts: string[]; dirs: string[]; uncommitted: boolean };

/** A runner for one case: it runs `body` in the case's shell, and says what the run said. */
export type UnderRunner = (shell: Shell, body: string) => ChildRun;

/** The run that passes, kept once it is made. */
export type PassingRunCache = { run?: PassingRun };

/** The checkout every case copies, once it is built. */
export type TemplateCache = { checkout?: string };
