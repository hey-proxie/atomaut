// @ts-check
/**
 * The paths a text names, and whether two spellings are one path. A module of its own so that the grouping of held findings (`held/held.ts`) can read paths without importing `descent/subject.ts`, which imports it. PURE.
 */

/** An address, which is taken out before paths are read: two texts that link one site are not about one file. */
const ADDRESS = /https?:\/\/\S+/g;
/** A path with a folder and an extension; a line number after it (`:139`) is not part of it. */
const PATH = /(?:[\w@.-]+\/)+[\w@.-]*\w\.[A-Za-z][A-Za-z0-9]{0,5}(?![\w/])/g;
/** Anything written with a folder, whatever it ends in. */
const FOLDERED = /(?<![\w@.-])(?:[\w@.-]+\/)+[\w@.-]*/g;
/** The end of a name that has an extension. */
const EXTENSION = /\.[A-Za-z][A-Za-z0-9]{0,5}$/;
/** A folder that reads as a file or ends in a full stop, so the words are a list (`Node.js/Next.js`, `i.e./e.g.`) and no path. */
const LISTED = /^.*[\w-](?:\.(?:js|ts)|\.)$/;

/** Whether no folder of `path` reads as a listed word. PURE. */
const isFolderPath = (path: string): boolean => path.split("/").slice(0, -1).every((folder) => !LISTED.test(folder));

/**
 * The paths `text` names, without their line numbers and a leading `./`. PURE.
 * @param text any words
 */
export const pathsIn = (text: string): string[] => (text.replaceAll(ADDRESS, " ").match(PATH) ?? []).filter(isFolderPath).map((path) => path.replace(/^(?:\.\/)+/, ""));

/**
 * The paths `text` names that end in no extension and have at least two slashes, addresses left out, without a leading `./` or `../` and a trailing slash or full stop. PURE.
 * @param text any words
 */
export const extensionlessPathsIn = (text: string): string[] =>
  (text.replaceAll(ADDRESS, " ").match(FOLDERED) ?? [])
    .map((path) => path.replace(/^(?:\.{1,2}\/)+/, "").replace(/[./]+$/, ""))
    .filter((path) => path.split("/").length > 2 && /[A-Za-z]/.test(path) && !EXTENSION.test(path) && isFolderPath(path));

const isEndingAtFolder = (longer: string, shorter: string): boolean => longer === shorter || longer.endsWith(`/${shorter}`);

/**
 * Whether the two are one path, a shorter one matching a longer one that ends in it at a folder boundary. PURE.
 * @param one a path
 * @param other another
 */
export const isSamePath = (one: string, other: string): boolean => isEndingAtFolder(one, other) || isEndingAtFolder(other, one);
