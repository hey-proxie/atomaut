/** The tone of a pull request's state word. */
export type PullTone = "merged" | "approved" | "draft" | "open" | "closed";

/** One pull request of a run as the page lists it: its link, its label, and its state. */
export type PullRow = Readonly<{ url: string; href: string; label: string; detail: string; state: string; tone: PullTone }>;

/** How a pull request reads on the page: its state word, the tone that colours it, and its detail. */
export type PullStateRow = Readonly<{ state: string; tone: PullTone; detail: string }>;
