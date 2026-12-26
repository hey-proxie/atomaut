import type { Fetch } from "../api/request.types.ts";

/** A page the return tests draw: its address, the stand-in it reads, how it is drawn, and what it draws once its data is in. */
export type ReturnPage = Readonly<{ path: string; serve: () => Fetch; draw: (fetchWith: Fetch) => void; drawn: () => Promise<unknown> }>;

/** The options of a return: the address to draw the page at, and the stand-in it reads when it is drawn again. */
export type ReturnOptions = Readonly<{ path?: string; again?: () => Fetch }>;

/** A control that writes on a page, which the test waits for: the page it is on, how to find it, and what opens it first. */
export type WriterControl = Readonly<{ page: ReturnPage; controls: () => readonly (Element | null)[]; open?: () => void }>;
