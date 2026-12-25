import { Skeleton, SkeletonBlock } from "../lifecycle/Skeleton.tsx";
import type { SettingsSkeletonProps } from "./SettingsSkeleton.types.ts";

const CARDS = [1, 2, 3, 4] as const;

/**
 * The Settings Loading board's layout: a title block and four cards, each a heading, a line and a panel.
 * @param props the skeleton's inputs.
 * @param props.label the text a screen reader hears while settings load.
 */
export function SettingsSkeleton({ label = "Loading settings" }: SettingsSkeletonProps) {
  return (
    <Skeleton label={label} className="skeleton-settings">
      <div className="sk sk-settings-title" />
      {settingsCards()}
    </Skeleton>
  );
}

function settingsCards() {
  return CARDS.map((card) => (
    <div key={card} className="skeleton-settings-card">
      <SkeletonBlock shape="count" />
      <SkeletonBlock shape="text" width="55%" />
      <div className="sk sk-settings-panel" />
    </div>
  ));
}
