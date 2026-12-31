/**
 * The edition as a PDF: the HTML Chrome prints from, the print, and the draft release it may go on.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ROOT } from "../../board/board-data.ts";
import { editionDay } from "../../board/board-discussion.ts";
import { CommandStopError } from "../../lib/processes/command-end.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { toHtml } from "../board-markdown.ts";
import { publishToDraftRelease } from "../edition-publishing.ts";
import { resolveChromeBinary } from "./chrome-binary.ts";
import type { MessageCarrier, PdfEditionOptions } from "./pdf-edition.types.ts";
import { PAGE_CSS } from "./print-style.ts";

/**
 * THE PDF, OPTIONAL SINCE #1290: kept for a day a file is wanted, and `--release` still means something only
 * beside it. The scheduled edition renders none and creates no release draft.
 * The PDF goes to Documents, where the chairman looks, because a board document is a deliverable rather than a log.
 * It is kept out of the repository because runs/ is shared, and a PDF written there every morning would be a writer no guard was designed for.
 * The intermediate HTML is Chrome's input rather than a deliverable, so it goes to a temporary folder.
 * @param stamped the edition's Markdown, already stamped for publishing
 * @param opts the options
 * @param opts.outFlag the folder given on the command line, or undefined
 * @param opts.release whether the PDF is also put on a draft release
 */
export function renderPdfEdition(stamped: string, { outFlag, release }: PdfEditionOptions) {
  const outDirectory = outFlag
    ?? path.join(process.env.HOME ?? ROOT, "Documents", `${path.basename(HOME_CHECKOUT)}-board-reports`);
  mkdirSync(outDirectory, { recursive: true });
  const stem = `a11ign-board-${editionDay()}`;
  const html = writeTemporaryHtml(stamped, stem);
  const pdf = path.join(outDirectory, `${stem}.pdf`);
  renderPdfWithChrome(html, pdf);
  process.stdout.write(`${pdf}\n`);
  if (release) publishToDraftRelease(pdf);
}

/**
 * Writes the intermediate HTML into a temporary folder and returns its path.
 * @param stamped the edition's Markdown, already stamped for publishing
 * @param stem the file name without its extension
 */
function writeTemporaryHtml(stamped: string, stem: string) {
  const directory = mkdtempSync(path.join(tmpdir(), "board-"));
  const html = path.join(directory, `${stem}.html`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><title>${stem}</title>`
    + `<style>${PAGE_CSS}</style>${toHtml(stamped)}`);
  return html;
}

/**
 * HEADLESS CHROME, not pandoc or a PDF library. Chrome is already on this machine because the capture
 * fleet needs a Chromium; pandoc is not installed and would make the board's daily document depend on
 * an operator running `brew install`. A dependency the board's report cannot be produced without is a
 * worse risk than a slightly plainer typeface.
 * @param html the intermediate HTML file Chrome prints from
 * @param pdf the PDF file to write
 */
function renderPdfWithChrome(html: string, pdf: string) {
  const chrome = chromeOrRefuse();
  console.error(`Using ${chrome}`);
  execFileSync(chrome, ["--headless", "--disable-gpu", "--no-pdf-header-footer",
    `--print-to-pdf=${pdf}`, `file://${html}`], { stdio: "pipe" });
}

/** The Chrome to render with; when there is none, stops the command with why, exit code 2. */
function chromeOrRefuse(): string {
  try {
    return resolveChromeBinary();
  } catch (error) {
    throw new CommandStopError(`REFUSING to render: ${(error as MessageCarrier).message}`, 2, { cause: error });
  }
}
