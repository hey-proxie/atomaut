import type { HostRepository } from "../../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Held, HeldRepository, HostStep, PickerDependencies } from "../onboard-repos.types.ts";
import type { Surroundings } from "../onboard-surroundings.types.ts";

/** The context step 2 uses to add a repository that is not held yet. */
export type ChooseAddableContext = Readonly<{ picked: HostStep["picked"]; held: Held; heldRepos: readonly HeldRepository[]; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** What a repository's line in the choices shows: whether it is held, and where. */
export type AddableHintContext = Readonly<{ repository: HostRepository; held: Held; heldRepos: readonly HeldRepository[]; surroundings: Surroundings }>;
