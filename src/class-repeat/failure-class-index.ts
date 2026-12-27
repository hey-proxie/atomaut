/**
 * The failure-class index: where it lives, the label that names a class on a row, its entries, and the parser that reads it. A leaf: it imports nothing, so the gate and the repeat reads can both use it.
 */

/** Where the index lives under the project checkout. */
export const FAILURE_CLASSES_PATH = ".agent-org/failure-classes.json";

/** The label an instance carries; what follows it is the class id. */
export const CLASS_LABEL_PREFIX = "class:";
