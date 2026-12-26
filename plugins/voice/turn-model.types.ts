/** The probability that the person has finished their turn, read by the model: what it is given, and what it answers. */
export type TurnModel = (samples: Float32Array) => Promise<number>;

/** A SHA-256 that a model's bytes must match, as hex. */
export type ModelDigest = Readonly<{ sha256: string }>;

/** Where a model is downloaded from, and the digest its bytes must have. */
export type ModelPin = Readonly<{ url: string; sha256: string }>;

/** What {@link lazyFinishedTurn} needs: where the model is kept, how to download it, and where to say why it is not used. */
export type TurnModelDependencies = Readonly<{ path: string; fetch: typeof fetch; log: (line: string) => void; load?: (path: string) => Promise<TurnModel>; pin?: ModelPin }>;

/** The minimal onnxruntime-node surface this module uses. */
export type Ort = {
  InferenceSession: { create: (path: string, options: object) => Promise<{ run: (feeds: Record<string, unknown>) => Promise<Record<string, { data: ArrayLike<number> }>> }> };
  Tensor: new (type: string, data: Float32Array, dims: readonly number[]) => unknown;
};
