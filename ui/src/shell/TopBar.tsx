import type { ReactNode } from "react";
import { Mark, RunsIcon, SettingsIcon, TicketsIcon } from "./icons.tsx";
import { isSettingsPage, runsHref, settingsHref, ticketsHref, type Page } from "./routes.ts";
import { useShell } from "./ShellProvider.tsx";

/**
 * The start of the top bar at 1024px and below (A11-427): the mark, which goes to Tickets, and the tabs Tickets, Runs and Settings. At 640px and below the wordmark is left out and the tabs are the
 * bottom tab bar, with the number of runs running on Runs. Neither is drawn above 1024px, where the sidebar has the mark and these links (`shell.css`). The top bar's other controls are the sidebar's own
 * bell, instance switcher and Search tickets button, which the same stylesheet sets in the bar's row, so each exists once.
 * @param props the top bar's inputs.
 * @param props.page the page shown, which marks its tab as current.
 */
export function TopBarStart({ page }: Readonly<{ page: Page }>) {
  return (
    <>
      <TopBarBrand />
      <TopBarTabs page={page} />
    </>
  );
}

function TopBarBrand() {
  return (
    <a className="topbar-brand" href={ticketsHref} aria-label="Atomaut, Tickets">
      <Mark />
      <span className="topbar-wordmark" aria-hidden="true">Atomaut</span>
    </a>
  );
}

function TopBarTabs({ page }: Readonly<{ page: Page }>) {
  return (
    <nav aria-label="Main" className="tabs">
      {tabsOf(page).map(({ href, label, icon, current, badge }) => <TopBarTab key={label} href={href} label={label} icon={icon} current={current} badge={badge} />)}
    </nav>
  );
}

function tabsOf(page: Page) {
  return [
    { href: ticketsHref, label: "Tickets", icon: <TicketsIcon />, current: page === "tickets", badge: null },
    { href: runsHref, label: "Runs", icon: <RunsIcon />, current: page === "runs" || page === "run", badge: <RunningBadge /> },
    { href: settingsHref, label: "Settings", icon: <SettingsIcon />, current: isSettingsPage(page), badge: null },
  ];
}

function TopBarTab({ href, label, icon, current, badge }: Readonly<{ href: string; label: string; icon: ReactNode; current: boolean; badge: ReactNode }>) {
  return (
    <a className="tab" href={href} {...(current ? { "aria-current": "page" as const } : {})}>
      {icon}
      <span className="tab-label">{label}</span>
      {badge}
    </a>
  );
}

/** The number of runs running on the Runs tab, which the phone's tab bar shows: nothing while the queue is read or no run is running. */
function RunningBadge() {
  const { runningRuns } = useShell();
  if (runningRuns === null || runningRuns === 0) return null;
  return <span className="tab-badge">{runningRuns}</span>;
}
