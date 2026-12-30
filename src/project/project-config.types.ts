import type { DoraRepository } from "../project-config/dora-reading.types.ts";
import type { LeakPattern } from "../project-config/leak-pattern-reading.types.ts";
import type { RoutingDeclaration } from "../project-config/routing-reading.types.ts";

/** A code repository the project declares: its key, and its `owner/name`. */
export type CodeRepository = { key: string, repo: string };

/** A tracker the project declares: its key, its repository, and the board it is kept on. */
export type Tracker = { key: string, repo: string, board: { owner: string, number: number } };

/** The whole declaration of a project, as {@link homeProjectDeclaration} reads it. */
export type ProjectDeclaration = { schema: number, tracker: Tracker[], code: CodeRepository[], leakPatterns: LeakPattern[], dora: DoraRepository[], offerMilestones: string[], routing: RoutingDeclaration, repo: string, boardOwner: string, boardNumber: number };

/** A project's folders: its checkout, and the folder its settings are kept in. */
export type HomeProject = { checkout: string, settings: string };

/** Where `resolveHomeProject` looks: each field defaults to this process's own. */
export type HomeWhere = { env?: Record<string, string | undefined>; toolDir?: string; beside?: string; cwd?: string; };

/** An error from a command that failed, carrying the exit status it failed with. */
export type ExitStatusError = { status?: number };

/** Tells whether a parsed host file has a shape. */
export type HostShape = (host: unknown) => boolean;

/** A refusal the test caught, as the error it was thrown with. */
export type ThrownRefusal = { error: unknown } | null;

/** The field a refusal names. */
export type NamedField = { field: string };

/** Lists the clones a host file declares for a clone path. */
export type ClonesDeclaration = (clone: string) => Record<string, string>;

/** The project's declaration, once it is read: the cache {@link homeProjectDeclaration} fills. */
export type HomeDeclarationCache = { declaration?: Readonly<ProjectDeclaration> };

/** The one declaration a test has put in place of the project's own, or `null` when none is. */
export type DeclarationSubstitution = { declaration: Readonly<ProjectDeclaration> | null };
