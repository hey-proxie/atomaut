import type { Held, PickerDependencies } from "../onboard-repos.types.ts";
import type { Checkout, Surroundings } from "../onboard-surroundings.types.ts";

/** What step 1 of the picker starts from: the checkouts it found in the folder, and whether the folder could be read. */
export type FolderPickContext = Readonly<{ found: readonly Checkout[]; folderRead: boolean; held: Held; dependencies: PickerDependencies; surroundings: Surroundings }>;
