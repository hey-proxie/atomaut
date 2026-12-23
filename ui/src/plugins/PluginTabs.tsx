import type { KeyboardEvent } from "react";

export type Tab = "integrations" | "claude";

const TABS: readonly Readonly<{ id: Tab; label: string }>[] = [
  { id: "integrations", label: "Integrations" },
  { id: "claude", label: "Claude plugins" },
];

export const tabId = (tab: Tab): string => `plugins-tab-${tab}`;
export const panelId = (tab: Tab): string => `plugins-panel-${tab}`;

/**
 * The two kinds of plugin, as tabs: the integrations atomaut runs and the Claude plugins its workers load. A count is blank while the plugins are being read. The arrow keys move between the
 * tabs, as a tablist does.
 * @param props the tabs' props
 * @param props.tab the tab shown
 * @param props.counts the plugin count of each tab, or null while it is read
 * @param props.onChoose takes the tab the person picks
 */
export function PluginTabs({ tab, counts, onChoose }: Readonly<{ tab: Tab; counts: Readonly<Record<Tab, number | null>>; onChoose: (tab: Tab) => void }>) {
  return (
    <div role="tablist" aria-label="Plugin kind" className="plugin-tabs" onKeyDown={(event) => moveByArrow(event, tab, onChoose)}>
      {TABS.map(({ id, label }) => (
        <button key={id} id={tabId(id)} type="button" role="tab" aria-selected={tab === id} aria-controls={panelId(id)} tabIndex={tab === id ? 0 : -1} className={`plugin-tab-button${tab === id ? " plugin-tab-button-on" : ""}`} onClick={() => onChoose(id)}>
          {label}
          {counts[id] === null ? null : <span className="plugin-tab-count">{counts[id]}</span>}
        </button>
      ))}
    </div>
  );
}

function moveByArrow(event: KeyboardEvent, tab: Tab, onChoose: (tab: Tab) => void) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const next = TABS[(TABS.findIndex(({ id }) => id === tab) + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length].id;
  onChoose(next);
  document.getElementById(tabId(next))?.focus();
}
