/** Types of after-merge-naming. */

/**
 * The words that say what a pull request body owes each After-merge line, shared by the reviewer's prompt and the worker's brief (HEY-343). A literal type, not a constant: a plugin imports core's types only and
 * core imports no plugin, so each side builds its sentence from a constant of this type, and changing the words on one side alone fails the typecheck.
 */
export type AfterMergeNaming = "names how that line will be run and by whom";
