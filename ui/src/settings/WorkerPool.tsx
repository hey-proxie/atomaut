import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";

import { SaveStateText } from "./SaveStateText.tsx";
import type { SetMaxText } from "./use-pool.types.ts";
import type { PauseControlProps, PoolControlProps } from "./WorkerPool.types.ts";

/**
 * "Worker pool": how many runs work at once, and whether workers are started. Both save as they change.
 * @param props the pool's state and its controls
 * @param props.pool the pool the page reads and changes
 */
export function WorkerPool({ pool }: PoolControlProps) {
  return (
    <section aria-labelledby="h-workers" className="settings-section">
      <h3 id="h-workers" className="settings-section-title">Worker pool</h3>
      <div className="settings-card">
        <WorkersAtOnceRow pool={pool} />
        <WorkersStartedRow pool={pool} />
      </div>
    </section>
  );
}

function WorkersAtOnceRow({ pool }: PoolControlProps) {
  return (
    <div className="settings-card-row">
      <div>
        <label htmlFor="workers-at-once" className="settings-label settings-label-block">Workers at once</label>
        <span className="settings-section-words">Up to this many runs work at the same time. The rest wait in the queue.</span>
      </div>
      <MaxControl pool={pool} />
    </div>
  );
}

function MaxControl({ pool }: PoolControlProps) {
  return (
    <span className="settings-control">
      <SaveStateText state={pool.maxState} />
      <MaxInput pool={pool} />
    </span>
  );
}

function WorkersStartedRow({ pool }: PoolControlProps) {
  const isPaused = pool.paused === true;
  return (
    <div className="settings-card-row">
      <div>
        <span className="settings-label settings-label-block">{isPaused ? "Workers are paused" : "Workers are started"}</span>
        <span className="settings-section-words">While paused, tickets you queue wait until workers are started.</span>
      </div>
      <PauseControl pool={pool} paused={isPaused} />
    </div>
  );
}

function PauseControl({ pool, paused }: PauseControlProps) {
  return (
    <span className="settings-control">
      <SaveStateText state={pool.pauseState} />
      <button type="button" className="ghost" disabled={pool.paused === null || pool.waiting} onClick={pool.togglePause}>{paused ? "Start workers" : "Pause"}</button>
    </span>
  );
}

/**
 * The number of workers. It commits on the browser's own `change` (leaving the field, Enter, or a step of its spinner), not on every keystroke. What the instance holds is what the field shows, after an answer and after a refusal puts it back.
 * @param props the pool whose number the field shows
 * @param props.pool the pool the page reads and changes
 */
function MaxInput({ pool }: PoolControlProps) {
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(pool.max === null ? "" : String(pool.max));
  useEffect(() => {
    if (pool.maxState.kind !== "saving") setText(pool.max === null ? "" : String(pool.max));
  }, [pool.max, pool.maxState]);
  const { setMax } = pool;
  useCommitOnChange(field, setMax);
  return <input ref={field} id="workers-at-once" className="settings-input settings-input-number" type="number" min={1} step={1} value={text} disabled={pool.max === null || pool.waiting} onChange={(event) => setText(event.target.value)} />;
}

function useCommitOnChange(field: RefObject<HTMLInputElement | null>, setMax: SetMaxText) {
  useEffect(() => {
    const input = field.current;
    const commit = () => setMax(input?.value ?? "");
    input?.addEventListener("change", commit);
    return () => input?.removeEventListener("change", commit);
  }, [field, setMax]);
}
