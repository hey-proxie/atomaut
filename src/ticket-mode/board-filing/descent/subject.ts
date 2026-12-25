// @ts-check
/**
 * Whether two tickets are about the same subject (HEY-324): the same file, or the same symptom. A finding about its parent ticket's subject is parked from the second generation on. PURE.
 */
import { HELD_LIKENESS, doesJoin, tokensOf, weightsOf } from "../held.ts";

/** A ticket's or a finding's words. */
export type Text = Readonly<{ title: string; description: string }>;

/** An address, which is taken out before paths are read: two texts that link one site are not about one file. */
const ADDRESS = /https?:\/\/\S+/g;
/** A path with a folder and an extension; a line number after it (`:139`) is not part of it. */
const PATH = /(?:[\w@.-]+\/)+[\w@.-]*\w\.[A-Za-z][A-Za-z0-9]{0,5}(?![\w/])/g;

/**
 * The paths `text` names, without their line numbers and a leading `./`. PURE.
 * @param text any words
 */
export const pathsIn = (text: string): string[] => (text.replace(ADDRESS, " ").match(PATH) ?? []).filter(isFolderPath).map((path) => path.replace(/^(?:\.\/)+/, ""));

/** A folder that reads as a file or ends in a full stop, so the words are a list (`Node.js/Next.js`, `i.e./e.g.`) and no path. */
const LISTED = /^.*[\w-](?:\.(?:js|ts)|\.)$/;

/** Whether no folder of `path` reads as a listed word. PURE. */
const isFolderPath = (path: string): boolean => !path.split("/").slice(0, -1).some((folder) => LISTED.test(folder));

const endsAtFolder = (longer: string, shorter: string): boolean => longer === shorter || longer.endsWith(`/${shorter}`);

/**
 * Whether `finding` is about what `parent` is about. PURE.
 * @param finding what a run found
 * @param parent the ticket whose run found it
 */
export function isSameSubject(finding: Text, parent: Text): boolean {
  return isSameFile(finding, parent) || isSameSymptom(finding.title, parent.title);
}

/**
 * Whether one path stands in both, a shorter one matching a longer one that ends in it at a folder boundary. PURE.
 * @param one a ticket's words
 * @param other another's
 */
function isSameFile(one: Text, other: Text): boolean {
  const theirs = pathsIn(`${other.title}\n${other.description}`);
  return pathsIn(`${one.title}\n${one.description}`).some((path) => theirs.some((each) => endsAtFolder(path, each) || endsAtFolder(each, path)));
}

/**
 * Whether the two titles are alike by the rule that groups held findings. PURE.
 * @param one a title
 * @param other another
 */
function isSameSymptom(one: string, other: string): boolean {
  const tokens = [tokensOf(one), tokensOf(other)] as const;
  return doesJoin(tokens, weightsOf(tokens), HELD_LIKENESS);
}
