/** The props of the failure banner: the server's sentence for a refused action, and how to clear it. */
export type FailureBannerProps = Readonly<{ refusal: string | null; clearRefusal: () => void }>;
