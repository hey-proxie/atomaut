import type { ReactNode } from "react";
import { ErrorState } from "../lifecycle/ErrorState.tsx";
import { isSettingsPage, type Page } from "./routes.ts";
import { ProjectsAndGoals } from "./ProjectsAndGoals.tsx";
import { SettingsNav } from "./SettingsNav.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { useShell } from "./ShellProvider.tsx";
import { DrainBanner } from "../updating/DrainBanner.tsx";
import { UpdatingScreen } from "../updating/UpdatingScreen.tsx";
import { useUpdateReport } from "../updating/use-update-report.ts";
import { useDrawReport } from "./use-draw-report.ts";

/** The padding and spacing of a page's main column: a list page, the run's, or Settings', as the boards have them. */
export type Layout = "list" | "detail" | "settings";

/**
 * The pages that carry the drain banner: the two the Draining boards draw.
 * @param page the page shown
 */
const hasDrainBanner = (page: Page): boolean => page === "tickets" || page === "runs";

/**
 * The frame every page sits in: the sidebar of the boards and the page's main column beside it. At 1024px and below the sidebar is the sticky top bar over the page, and at 640px and below its tabs are
 * the bottom tab bar (`shell.css`). While the page is in the middle of an update the main column shows the Updating card and keeps the page, hidden, and the sidebar stays as the last known state; otherwise the Tickets and
 * Runs pages carry the drain banner above the page. The frame also writes down what the page showed of an update and sends it once it is Back, and sends how long the page took to draw; neither changes anything on screen. `children` is the page. `middle`, when a page gives it, is the sidebar's middle section in place of the one the frame knows for that page: the Runs page's status rail. The page stays mounted while the card shows, so what a person has typed or ticked is still there if the board comes back with nothing to say.
 * @param props the frame's props
 * @param props.page the page shown
 * @param props.middle the sidebar's middle section, when the page gives one
 * @param props.children the page
 */
export function ShellFrame({ page, middle, children }: Readonly<{ page: Page; middle?: ReactNode; children: ReactNode }>) {
  const { update, connection, client } = useShell();
  useUpdateReport({ page, update, connection, client });
  useDrawReport(page, client);
  return (
    <div className="shell">
      <ShellSidebar page={page} middle={middle} />
      <ShellMain page={page}>{children}</ShellMain>
    </div>
  );
}

function ShellSidebar({ page, middle }: Readonly<{ page: Page; middle?: ReactNode }>) {
  return (
    <Sidebar page={page}>
      <div className="sidebar-middle">{middle ?? <MiddleSection page={page} />}</div>
    </Sidebar>
  );
}

function ShellMain({ page, children }: Readonly<{ page: Page; children: ReactNode }>) {
  const { update } = useShell();
  const updating = update.kind !== "none";
  return (
    <main className={`shell-main shell-main-${layoutOf(page)}${updating ? " shell-main-updating" : ""}`}>
      {update.kind === "none" ? null : <UpdatingScreen view={update} />}
      {updating || !hasDrainBanner(page) ? null : <DrainBanner />}
      {updating ? null : <ConnectionsRefusal />}
      <div className="shell-page" hidden={updating}>{children}</div>
    </main>
  );
}

/** A connections file the service refused: its own sentence in the shared error banner, with Retry reading the connections again. */
function ConnectionsRefusal() {
  const { connectionsRefusal, retryConnections } = useShell();
  return connectionsRefusal === null ? null : <ErrorState refusal={connectionsRefusal} onRetry={retryConnections} />;
}

/**
 * The sidebar's middle section of each page: the projects and goals on Tickets, the Settings sub-nav on Settings and Plugins, and nothing on a run. The Runs page gives its own (the status rail).
 * @param props the middle section's props
 * @param props.page the page shown
 */
function MiddleSection({ page }: Readonly<{ page: Page }>) {
  if (page === "tickets") return <ProjectsAndGoals />;
  if (isSettingsPage(page)) return <SettingsNav page={page} />;
  return null;
}

/**
 * Which layout a page has.
 * @param page the page shown
 */
export function layoutOf(page: Page): Layout {
  if (page === "run") return "detail";
  return isSettingsPage(page) ? "settings" : "list";
}
