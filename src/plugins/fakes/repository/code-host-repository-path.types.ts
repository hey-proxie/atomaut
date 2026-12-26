import type { RepositoryPathRead } from "../../contracts/code-host-repository-path.types.ts";

/** What the fake holds of repositories' paths (`answers`, by `repositoryPathKey`), and each read it was asked for, in order (`asked`): a test seeds the one and reads the other. */
export type FakeRepositoryPaths = { answers: Map<string, RepositoryPathRead | null>; asked: { repository: string; path: string; ref: string | undefined }[] };
