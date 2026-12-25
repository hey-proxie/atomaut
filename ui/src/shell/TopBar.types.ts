import type { ReactNode } from "react";

/** The props of a tab of the top bar: where it goes, what it says, its icon, whether it is current, and its badge. */
export type TopBarTabProps = Readonly<{ href: string; label: string; icon: ReactNode; current: boolean; badge: ReactNode }>;
