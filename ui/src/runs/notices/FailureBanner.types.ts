/** The props of the failure banner: the sentence it says, an optional title, and the retry and dismiss actions. */
export type FailureBannerProps = Readonly<{ sentence: string | null; title?: string; onRetry: () => void; onDismiss: () => void }>;
