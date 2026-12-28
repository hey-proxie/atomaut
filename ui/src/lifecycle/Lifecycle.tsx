import { ErrorState } from "./ErrorState.tsx";
import type { ErrorPageArguments, LifecycleProps, ReconnectingPageArguments, UnreachablePageArguments } from "./Lifecycle.types.ts";
import { ReconnectingNote } from "./ReconnectingNote.tsx";
import { UnreachableFrame } from "./UnreachableFrame.tsx";

/**
 * One page's lifecycle, driven by the polling hook's state: `loading` is the skeleton, `empty` the empty panel, `ready` the page, `error` the error banner with Retry above the
 * last good data, `unreachable` the unreachable frame above it, and `reconnecting` (the instance is restarting) a quiet "Reconnecting..." line above it, with the skeleton
 * before any data. The pages pick the words and layouts; this picks which one is shown.
 * @param props the polling result, the layouts and the connection it is read for
 * @param props.view the polling hook's state, its last good data and its refusal
 * @param props.skeleton the page's loading layout
 * @param props.empty the page's empty panel
 * @param props.connection the SSH connection the read is for
 * @param props.onDismiss present for the pages whose boards have a Dismiss on the error banner
 * @param props.children draws the page from the data
 */
export function Lifecycle<T>({ view, skeleton, empty, connection, onDismiss, children }: LifecycleProps<T>) {
  const lastGood = () => (view.data === null ? null : children(view.data));
  switch (view.state) {
    case "loading": { return <>{skeleton}</>;
    }
    case "empty": { return <>{empty}</>;
    }
    case "ready": { return <>{lastGood()}</>;
    }
    case "error": { return errorPage({ view, onDismiss, lastGood });
    }
    case "reconnecting": { return reconnectingPage({ view, skeleton, lastGood });
    }
    case "unreachable": { return unreachablePage({ view, connection, lastGood });
    }
  }
}

function errorPage<T>({ view, onDismiss, lastGood }: ErrorPageArguments<T>) {
  return (
    <>
      <ErrorState refusal={view.refusal ?? ""} onRetry={view.refresh} {...(onDismiss === undefined ? {} : { onDismiss })} />
      {lastGood()}
    </>
  );
}

function reconnectingPage<T>({ view, skeleton, lastGood }: ReconnectingPageArguments<T>) {
  return (
    <>
      <ReconnectingNote refusal={view.refusal} />
      {view.data === null ? skeleton : lastGood()}
    </>
  );
}

function unreachablePage<T>({ view, connection, lastGood }: UnreachablePageArguments<T>) {
  return (
    <UnreachableFrame name={connection} refusal={view.refusal ?? ""}>
      {lastGood()}
    </UnreachableFrame>
  );
}
