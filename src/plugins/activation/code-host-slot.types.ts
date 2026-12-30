import type { PickScope } from "../../ticket-mode/settings/index.types.ts";
import type { CodeHost } from "../contracts/code-host.types.ts";
import type { RowsProjectHelpers, RowsReadHelpers } from "../contracts/code-host-rows/record-shapes.types.ts";
import type { LoadedPlugin } from "../manifest.types.ts";
import type { CodeHostPolicy } from "../manifest/code-host-policy.types.ts";

/** What an activation answers that the slot reads: the plugins it loaded and the code host among them. */
export type ActivatedHost = Readonly<{ loaded: readonly LoadedPlugin[]; codeHost(): CodeHost }>;

/** Gives the rows helpers the code host's rows read with, which a code host registers once it is loaded. */
export type RowsReadSource = () => RowsReadHelpers;

/** Gives the rows helpers the code host's rows project with, which a code host registers once it is loaded. */
export type RowsProjectSource = () => RowsProjectHelpers;

/** Reads the host file the environment names, or returns null when there is none. */
export type HostFileReader = (environment: NodeJS.ProcessEnv) => string | null;

/** The options of the light plugin deps core gives a plugin, before the messaging and publishing helpers are added. */
export type LightPluginDependenciesOptions = Readonly<{ env: Readonly<Record<string, string | undefined>>; stateDir: string; pick: PickScope; clones?: Readonly<Record<string, string>>; review?: CodeHostPolicy["review"]; recordCalls?: boolean }>;

/** The state of the code host slot, kept in one object so that the module assigns to nothing it did not declare. */
export type SlotState = {
  activated: ActivatedHost | null;
  substitute: CodeHost | null;
  loadedForRows: CodeHost | null;
  rowsReadSource: RowsReadSource | null;
  rowsProjectSource: RowsProjectSource | null;
  hostFileReader: HostFileReader;
};
