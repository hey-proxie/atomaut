/** The fetches a sidebar page sent: the paths they asked, in order. */
export type Fetched = Readonly<{ paths: readonly string[] }>;

/** A sidebar page in the test: its address, and how it is opened, which gives the fetches it sent. */
export type SidebarPageCase = Readonly<{ path: string; open: () => readonly Fetched[] }>;
