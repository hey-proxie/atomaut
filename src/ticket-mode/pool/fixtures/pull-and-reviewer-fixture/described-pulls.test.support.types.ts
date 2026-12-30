/** The shapes of the described pull requests. */

import type { PullFeedback } from "../../../../plugins/contracts/code-host.ts";
import type { Described } from "../pull-feedback-fixture.test.support.types.ts";

/** A pull request as the fake code host describes it, by its url. */
export type DescribedOf = (url: string) => Described | undefined;

/** Whether a pull request is held, given its feedback when a read asks for it. */
export type HoldOf = (url: string, feedback?: Partial<PullFeedback>) => boolean;

/** What `ghFor` holds a pull request by: the pull request at a url as it is described, and the hold that seeds it. */
export type Holds = { described: DescribedOf; isHeld: HoldOf };
