/**
 * Every page of a publication, rendered into the staging directory; one that fails is collected, and refused once the others are in place.
 */
import { join } from "node:path";

import { MAP_PAGE, written } from "./page-files.ts";
import type { Page, PageRenderer, PageToRender, RenderAllInput, RenderedPage, RenderOutcome, RenderOutcomeInput } from "./render-pages.types.ts";

/**
 * Render every page into `staging`; what succeeded is returned, what failed is returned apart, and NOTHING is thrown here so one broken row does not hold back the others. A row in `held` is not
 * rendered: its page is already in place, and it is listed as `held` so it is neither moved nor retired.
 *
 * @param options the staging directory, the rows and the pages already in place, and the renderer
 * @param options.staging the staging directory
 * @param options.rows the rows whose swimlanes are wanted
 * @param options.held the rows whose pages are already in place
 * @param options.render renders one page into the staging directory
 */
export function renderAll({ staging, rows, held, render }: RenderAllInput) {
  const pages: RenderedPage[] = [];
  const failed: string[] = [];
  for (const { file, label, page } of pagesToRender(staging, rows)) {
    const outcome = renderOutcomeOf({ page, held, render });
    if (outcome.failure === null) pages.push({ file, label, held: outcome.held });
    else failed.push(`${file}: ${outcome.failure}`);
  }
  return { pages, failed };
}

function pagesToRender(staging: string, rows: number[]): PageToRender[] {
  return [{ file: MAP_PAGE, label: "Process map: merged rows, last seven days", page: { kind: "map", out: join(staging, MAP_PAGE) } },
    ...rows.map((row) => ({ file: `row-${row}.html`, label: `Swimlane: #${row}`, page: { kind: "row" as const, row, out: join(staging, `row-${row}.html`) } }))];
}

function renderOutcomeOf({ page, held, render }: RenderOutcomeInput): RenderOutcome {
  if (page.row !== undefined && held.has(page.row)) return { held: true, failure: null };
  return { held: false, failure: renderFailureOf(page, render) };
}

function renderFailureOf(page: Page, render: PageRenderer): string | null {
  try {
    renderWritten(page, render);
    return null;
  } catch (error) {
    return String((error as Error).message).split("\n", 1)[0];
  }
}
function renderWritten(page: Page, render: PageRenderer) {
  render(page);
  if (!written(page.out)) throw new Error("the renderer returned without writing the page");
}

export function refuseFailedPages(published: number, failed: string[]) {
  if (failed.length > 0) throw new Error(`${failed.length} of ${failed.length + published} pages were not regenerated (the others are published, no stamp is written so the next run retries):\n${failed.join("\n")}`);
}
