/**
 * The `index.html` that links a publication's pages and says what it was read at.
 */
import { esc } from "../reports/swimlane/figure-text.ts";
import type { IndexPageInput, PageLink } from "./index-page.types.ts";

const indexItem = ({ file, label }: PageLink) => `<li><a href="${esc(file)}">${esc(label)}</a></li>`;
const indexHead = ([repository, sha]: [string, string]) => `<li>${esc(repository)} <code>${esc(sha.slice(0, 9))}</code></li>`;

export function indexPage({ generatedAt, reason, heads, pages, failed }: IndexPageInput) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Trace pages</title></head>
<body><h1>Trace pages</h1>
<p>Regenerated ${esc(new Date(generatedAt).toISOString())} because ${esc(reason)}.</p>
<ul>${pages.map(indexItem).join("")}</ul>
${failed.length > 0 ? `<h2>Not regenerated</h2><ul>${failed.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>` : ""}
<h2>Read at</h2><ul>${Object.entries(heads).map(indexHead).join("")}</ul>
</body></html>
`;
}
