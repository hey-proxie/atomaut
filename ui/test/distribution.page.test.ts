import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

import { compareCodeUnits } from "../../src/lib/code-unit-order.ts";
import { requireBuild, UI_ROOT } from "./site.ts";

const DIST = join(UI_ROOT, "dist");
/** The pages that hold the shell: one for each route that has its own file. */
const SHELL_PAGES = ["lessons/index.html", "outcomes/index.html", "runs/index.html", "settings/machine/index.html", "settings/models/index.html", "settings/plugins/index.html", "settings/workers/index.html", "tickets/index.html"];

function filesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

beforeAll(() => requireBuild());

describe("the build, as static files", () => {
  it("holds only static assets and no server entry", () => {
    const extensions = new Set(filesUnder(DIST).map((path) => extname(path)));
    expect([...extensions].toSorted(compareCodeUnits)).toEqual([".html", ".js", ".woff2"]);
    expect(existsSync(join(DIST, "server"))).toBe(false);
    expect(existsSync(join(DIST, "_worker.js"))).toBe(false);
  });

  it("bundles a woff2 for each family", () => {
    const fonts = filesUnder(DIST).filter((path) => path.endsWith(".woff2"));
    expect(fonts.some((path) => /inter-latin-wght-normal\..*\.woff2$/.test(path))).toBe(true);
    expect(fonts.some((path) => /jetbrains-mono-latin-wght-normal\..*\.woff2$/.test(path))).toBe(true);
  });

  it("links no stylesheet from any page, since the instance's page policy allows only inline styles", () => {
    const pages = filesUnder(DIST).filter((path) => path.endsWith(".html"));
    const shellPages = pages.filter((path) => readFileSync(path, "utf8").includes("<astro-island"));
    expect(shellPages.map((path) => path.slice(DIST.length + 1)).toSorted(compareCodeUnits)).toEqual(SHELL_PAGES);
    expect(pages.filter((path) => /<link[^>]+rel="stylesheet"/.test(readFileSync(path, "utf8")))).toEqual([]);
    expect(shellPages.filter((path) => !/<style[ >]/.test(readFileSync(path, "utf8")))).toEqual([]);
  });

  it("holds no font as a data: address, which the instance's page policy refuses for a font", () => {
    const pages = filesUnder(DIST).filter((path) => path.endsWith(".html"));
    expect(pages.filter((path) => /url\(\s*["']?data:/.test(readFileSync(path, "utf8")))).toEqual([]);
  });

  it("links the icons and names the home screen in every page, the two redirects included", () => {
    const pages = filesUnder(DIST).filter((path) => path.endsWith(".html"));
    expect(pages.map((path) => path.slice(DIST.length + 1))).toEqual(expect.arrayContaining(["index.html", "settings/index.html"]));
    for (const path of pages) {
      const tags = readFileSync(path, "utf8").match(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*>|<meta name="apple-mobile-web-app-title"[^>]*>/g) ?? [];
      expect({ path, tags: tags.map((tag) => tag.replaceAll(/\s*\/?>$/g, "")) }).toEqual({
        path,
        tags: [
          '<link rel="icon" href="/favicon.ico" sizes="32x32"',
          '<link rel="icon" href="/favicon.svg" type="image/svg+xml"',
          '<link rel="apple-touch-icon" href="/apple-touch-icon.png"',
          '<link rel="manifest" href="/manifest.webmanifest"',
          '<meta name="apple-mobile-web-app-title" content="atomaut"',
        ],
      });
    }
  });

  it("names no http(s) address in a page or a stylesheet", () => {
    const pages = filesUnder(DIST).filter((path) => path.endsWith(".html") || path.endsWith(".css"));
    expect(pages.length).toBeGreaterThan(1);
    const addresses = pages.flatMap((path) => readFileSync(path, "utf8").match(/https?:\/\/[^\s"')]+/g) ?? []);
    expect(addresses).toEqual([]);
  });
});
