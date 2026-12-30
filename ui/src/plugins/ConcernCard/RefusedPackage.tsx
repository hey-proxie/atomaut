import { Check } from "./Check.tsx";
import { RefusedHead } from "./RefusedHead.tsx";
import type { RefusedPackageProps } from "./RefusedPackage.types.ts";

/**
 * A package the registry refused: a red row with doctor's reason and fix, since it names no concern.
 * @param props the package's props
 * @param props.plugin the package's name
 * @param props.failure why the registry refused it, and the fix doctor suggests
 */
export function RefusedPackage({ plugin, failure }: RefusedPackageProps) {
  return (
    <section className="plugin-card" aria-label={plugin}>
      <RefusedHead plugin={plugin} />
      <div className="plugin-body">
        <Check row={{ name: plugin, detail: failure.why, tone: "danger", fixes: [failure.fix] }} />
      </div>
    </section>
  );
}
