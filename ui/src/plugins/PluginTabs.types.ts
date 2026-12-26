/** The two kinds of plugin the page lists: the atomaut integrations and the Claude plugins. */
export type Tab = "integrations" | "claude";

/** One tab of the plugin kinds: its key and the words on it. */
export type TabEntry = Readonly<{ id: Tab; label: string }>;

/** The props of the tabs: the tab shown, the plugin count of each tab, and the choice of a tab. */
export type PluginTabsProps = Readonly<{ tab: Tab; counts: Readonly<Record<Tab, number | null>>; onChoose: TabChoice }>;

/** Takes the tab the person picks. */
export type TabChoice = (tab: Tab) => void;
