/** One open pull request as the listing prints it: its number, its URL, its head branch, and its labels when it has them. */
export type OpenPullHeadRow = { number: number; url: string; headRefName: string; labels?: { name: string }[] };

/** The open pull request listing: the parsed answer, or the failure that says why no answer was had. */
export type OpenPullListing = { parsed: unknown } | { failure: string };
