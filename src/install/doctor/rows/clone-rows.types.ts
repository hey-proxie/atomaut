import type { DeclaredRepository } from "../../../project/declared-clone.types.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";

/** What the organisation's listing of repositories answers: the repositories with no clone, or why the listing is unreadable. */
export type CloneListing = ReturnType<NonNullable<DoctorDependencies["unclonedRepositories"]>>;

/** Reads the organisation's listing of repositories, as the clone rows ask it. */
export type CloneListingReader = () => CloneListing;

/** The project's declared repositories, or why they cannot be read. */
export type DeclaredOrWhy = { code: readonly DeclaredRepository[] } | { why: string };

/** One declared repository as the clone row checks it: the repository, the repositories it is declared in, the host's clones and the answers the doctor gives. */
export type CloneCheckInput = { declared: DeclaredRepository; code: readonly DeclaredRepository[]; clones: TicketSettings["clones"]; remote: (path: string) => string | undefined; dependencies: Pick<DoctorDependencies, "repairs" | "currentRepositoryName"> };

/** A declared repository with no clone, and the keys its clone was looked for under. */
export type MissingClone = { repo: string; tried: readonly string[] };

/** The host file as the clone tests read it back: its `tickets` block, when it has one. */
export type HostFileWithTickets = { tickets?: object };

/** What says whether a clone is still the repository declared for it: the reader of a clone's origin, and what the project declares. */
export type DeclaredClones = Readonly<{ remote: (path: string) => string | undefined; code: readonly DeclaredRepository[] }>;
