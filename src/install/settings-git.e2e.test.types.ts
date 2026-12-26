/** What `withGitDir` runs while `GIT_DIR` is set. */
export type GitDirectoryBody<T> = () => Promise<T>;
