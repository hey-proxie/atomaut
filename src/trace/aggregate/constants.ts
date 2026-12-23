/** The fixed numbers of the aggregate report: the week, the rank percentiles, the list lengths, and the words a figure that is not held or not derivable is printed as. */
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const DAYS_PER_WEEK = 7;
export const WEEK_MS = DAYS_PER_WEEK * MS_PER_DAY;
/** 1970-01-01 was a Thursday, so a Monday-first week numbers Thursday 3. */
export const THURSDAY = 3;
export const FIRST_RANK_PERCENT = 50;
export const LAST_RANK_PERCENT = 90;
export const PERCENT = 100;
export const DEAREST = 10;
export const UNPRICED_LISTED = 5;
export const DIFFERENCES_LISTED = 8;
/** The classes read off GitHub's events, which a week with unread rows holds only part of. */
export const GITHUB_CLASSES = new Set(["rereview", "requeue", "ci-rerun"]);
export const DOLLAR_DECIMALS = 4;
export const SHARE_DECIMALS = 1;
export const NOT_DERIVABLE = "not derivable";
export const NOT_HELD = "not held";
