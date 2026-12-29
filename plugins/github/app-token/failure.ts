import type { FailureOptions, MintStage } from "./failure.types.ts";

/** A failure that names WHERE it stopped, so the incident a wrapper records says whether the key, the app or the installation is wrong. */
export class AppTokenFailure extends Error {
  stage: MintStage;
  constructor(stage: MintStage, why: string, options?: FailureOptions) {
    super(`app token: ${stage}: ${why}`, options);
    this.name = "AppTokenFailure";
    this.stage = stage;
  }
}
