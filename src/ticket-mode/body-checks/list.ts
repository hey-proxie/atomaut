// @ts-check
/**
 * The checks a pull request's description decides (HEY-369), as the repository itself lists them in {@link BODY_CHECKS_PATH}: the one list, which `pr-body-edit.yml` reads to rerun them after an edit and the board reads to know that
 * nothing is left to do. PURE.
 */

/** Where a repository lists its body checks. */
export const BODY_CHECKS_PATH = ".github/body-checks.json";

/** One check the description decides: its `job`, the start of the `step`'s name when only that step of the job reads the description, and `add`, the words that say what to put in the description. */
export type BodyCheck = Readonly<{ job: string; step?: string; add: string }>;

/** The list: the body checks, and the jobs that only `follows` them, which fail when they do and are no cause of their own. */
export type BodyChecks = Readonly<{ checks: readonly BodyCheck[]; follows: readonly string[] }>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isName = (value: unknown): value is string => typeof value === "string" && value !== "";
const isCheck = (value: unknown): value is BodyCheck => isObject(value) && isName(value.job) && isName(value.add) && (value.step === undefined || isName(value.step));
const isList = (value: unknown): value is BodyChecks =>
  isObject(value) && Array.isArray(value.checks) && value.checks.length > 0 && value.checks.every(isCheck) && Array.isArray(value.follows) && value.follows.every(isName);

/**
 * The list in `text`, or null for a text that is not one.
 * @param text the file's text
 */
export function parseBodyChecks(text: string): BodyChecks | null {
  try {
    const value: unknown = JSON.parse(text);
    return isList(value) ? value : null;
  } catch (error) {
    void error;
    return null;
  }
}
