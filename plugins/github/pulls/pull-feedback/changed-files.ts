import type { PullAddressParts } from "../../index.types.ts";
import type { PullSnapshots } from "../pull-snapshot.types.ts";
import { MAX_FILE_PAGES } from "../pull-snapshot/queries.ts";
import type { ChangedFiles, FilesPage } from "./changed-files.types.ts";

const isFilesPage = (page: unknown): page is FilesPage =>
  page !== null && typeof page === "object" && "nodes" in page && Array.isArray(page.nodes) && page.nodes.every((file: unknown) => typeof file === "object" && file !== null && "path" in file && typeof file.path === "string")
  && "pageInfo" in page && page.pageInfo !== null && typeof page.pageInfo === "object" && "hasNextPage" in page.pageInfo && typeof page.pageInfo.hasNextPage === "boolean";

/**
 * Every file the pull request changes: the page the first read returned, then the pages after it, one read each, up to {@link MAX_FILE_PAGES}.
 * `complete` is true only when the last page read says no page follows. A page that is missing or of another shape, the first included, and pages
 * left past the cap, leave it false with the paths read so far: files not seen are unknown, never none. A page that cannot be read throws, so the
 * read is no reading at all. The pages after the first are read through the snapshots (`pulls/pull-snapshot.ts`).
 * @param pull the pull request whose changed files are read
 * @param first the first page of its changed files, as the read answered it
 * @param snapshots the snapshots the later pages are read through
 */
export async function changedFiles(pull: PullAddressParts, first: unknown, snapshots: PullSnapshots): Promise<ChangedFiles> {
  const paths: string[] = [];
  let pages = 1;
  let step = readFilesPage(first, pages, paths);
  while (typeof step === "string") {
    pages += 1;
    step = readFilesPage(await morePageOf(snapshots, pull, step), pages, paths);
  }
  return step;
}

/** Adds the paths of `page`, the number `pages` of the pages read so far, to `paths`: the end cursor of the page after it when one is to be read, else what {@link changedFiles} answers. */
function readFilesPage(page: unknown, pages: number, paths: string[]): ChangedFiles | string {
  if (!isFilesPage(page)) return { paths, complete: false };
  paths.push(...page.nodes.map((file) => file.path));
  if (!page.pageInfo.hasNextPage) return { paths, complete: true };
  if (pages >= MAX_FILE_PAGES || typeof page.pageInfo.endCursor !== "string") return { paths, complete: false };
  return page.pageInfo.endCursor;
}

/** The page of the changed files of `pull` that follows `cursor`, read through `snapshots`. THROWS for an answer that is no object. */
async function morePageOf(snapshots: PullSnapshots, pull: PullAddressParts, cursor: string): Promise<unknown> {
  const page = await snapshots.moreFiles(`${pull.owner}/${pull.repo}`, pull.number, cursor);
  if (page === null || typeof page !== "object") throw new Error("a page of the changed files did not answer");
  return page;
}
