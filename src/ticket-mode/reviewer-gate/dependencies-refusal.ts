/**
 * How a refusal for a checkout's packages opens (HEY-275), in a file that imports nothing: the board reads it as it starts, before the host file is known to be good.
 *
 * @module
 */

/** How every refusal of a checkout that has its head and not its packages opens: the review-checkouts signal reads it. */
export const DEPENDENCIES_REFUSAL_PREFIX = "no review dependencies";
