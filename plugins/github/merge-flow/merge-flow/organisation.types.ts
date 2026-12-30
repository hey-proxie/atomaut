import type { RepositoryAnswer } from "./answers.types.ts";
import type { ListedRepository } from "./listed-repositories.types.ts";

/** What one page of an organisation's listing says: the whole answer (`listed`), that GitHub finds no organisation by that login, or the repositories of this page and the cursor of the next. */
export type Page = "not an organisation" | Readonly<{ listed: readonly ListedRepository[]; after: string | undefined }>;

/** What a listing of an organisation is at a given point: each page's answer is told back to it as the next step. */
export type PageSteps = Generator<string, Listing | null, Record<string, unknown> | null>;

/** What a listing of an organisation comes to: its repositories, or that it is no organisation. */
export type Listing = readonly ListedRepository[] | "not an organisation";

/** Where the listing stands after a page: finished with a {@link Listing} (null where it could not be read whole), or to go on after the cursor `after`. */
export type PageStep = Readonly<{ finished: Listing | null }> | Readonly<{ after: string | null }>;

/** An organisation as one page of its listing answers it. */
export type OrganisationAnswer = { repositories?: { nodes?: RepositoryAnswer[]; pageInfo?: { hasNextPage?: unknown; endCursor?: unknown } } };
