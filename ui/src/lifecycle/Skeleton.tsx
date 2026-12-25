import type { ListSkeletonProps, SkeletonRowProps, SkeletonProps, SkeletonBlockProps, DetailSkeletonProps, SidebarSkeletonProps, SidebarGroupSkeletonProps } from "./Skeleton.types.ts";
const ROW_WIDTHS: readonly string[] = ["62%", "48%", "71%", "55%", "66%", "44%", "58%", "69%"];

/**
 * The loading layout of a page that is a list in a panel: the Tickets, Runs, Settings and Plugins boards' skeleton, with `rows` rows.
 * @param props the layout's props
 * @param props.label what is loading
 * @param props.rows how many rows the list draws, 8 by default
 */
export function ListSkeleton({ label, rows = 8 }: ListSkeletonProps) {
  return (
    <Skeleton label={label} className="skeleton-panel">
      <div className="skeleton-panel-head">
        <SkeletonBlock shape="box" />
        <SkeletonBlock shape="count" />
      </div>
      {Array.from({ length: rows }, (_, index) => <SkeletonRow key={index} width={ROW_WIDTHS[index % ROW_WIDTHS.length]} />)}
    </Skeleton>
  );
}

function SkeletonRow({ width }: SkeletonRowProps) {
  return (
    <div className="skeleton-panel-row">
      <SkeletonBlock shape="box" />
      <SkeletonBlock shape="dot" />
      <SkeletonBlock shape="heading-short" />
      <SkeletonBlock shape="text" width={width} />
      <span className="skeleton-spacer" />
      <SkeletonBlock shape="pill" />
    </div>
  );
}

/**
 * A group of skeleton blocks a screen reader hears as one status: `label` says what is loading ("Loading tickets"). Every page's loading layout and the
 * sidebar's are made of this, so the pattern, its markup and its motion (and the reduced-motion rule) are one.
 * @param props the group's props
 * @param props.label what is loading
 * @param props.className extra classes for the group
 * @param props.children the skeleton blocks the group holds
 */
export function Skeleton({ label, className = "", children }: SkeletonProps) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`skeleton ${className}`.trim()}>
      {children}
    </div>
  );
}

/**
 * One shimmering block. `width` is a share of its row (`"80%"`), as the boards size their lines; without it the shape's own width applies.
 * @param props the block's props
 * @param props.shape the block's size, as a token of the stylesheet
 * @param props.width the block's width, or undefined for the shape's own
 */
export function SkeletonBlock({ shape = "line", width }: SkeletonBlockProps) {
  return <div className={`sk sk-${shape}`} style={width === undefined ? undefined : { width }} />;
}

/**
 * The loading layout of one run: its breadcrumb, its title, and the two columns beneath.
 * @param props the layout's props
 * @param props.label what is loading
 */
export function DetailSkeleton({ label }: DetailSkeletonProps) {
  return (
    <Skeleton label={label} className="skeleton-detail">
      <SkeletonBlock shape="crumb" />
      <DetailHeadSkeleton />
      <DetailColumnsSkeleton />
    </Skeleton>
  );
}

function DetailHeadSkeleton() {
  return (
    <div className="skeleton-detail-head">
      <SkeletonBlock shape="avatar" />
      <div className="skeleton-detail-title">
        <SkeletonBlock shape="title" width="70%" />
        <SkeletonBlock shape="subtitle" />
      </div>
    </div>
  );
}

function DetailColumnsSkeleton() {
  return (
    <div className="skeleton-detail-columns">
      <div className="skeleton-detail-main">
        <SkeletonBlock shape="block" />
        <SkeletonBlock shape="panel" />
      </div>
      <SkeletonBlock shape="side" />
    </div>
  );
}

/**
 * The sidebar's loading layout where it lists the Projects and the Goals, or the Run status rail: `groups` headings each over three lines.
 * @param props the sidebar's props
 * @param props.label what is loading
 * @param props.groups how many groups the sidebar draws, 2 by default
 */
export function SidebarSkeleton({ label, groups = 2 }: SidebarSkeletonProps) {
  return (
    <Skeleton label={label} className="skeleton-sidebar">
      {Array.from({ length: groups }, (_, group) => <SidebarGroupSkeleton key={group} first={group === 0} />)}
    </Skeleton>
  );
}

function SidebarGroupSkeleton({ first }: SidebarGroupSkeletonProps) {
  return (
    <div className="skeleton-sidebar-group">
      <SkeletonBlock shape={first ? "heading" : "heading-short"} />
      <SkeletonBlock shape="line" />
      <SkeletonBlock shape="line" width="80%" />
      <SkeletonBlock shape="line" width={first ? "65%" : "85%"} />
    </div>
  );
}
