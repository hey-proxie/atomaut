/** The props of the boards' error banner: the backend's sentence and the actions it offers. */
export type ErrorStateProps = Readonly<{ refusal: string; title?: string; onRetry: () => void; onDismiss?: () => void }>;

/** The props of the banner's text: its sentence and the bold line over it, when there is one. */
export type AlertTextProps = Readonly<{ refusal: string; title?: string }>;

/** The props of the banner's buttons: Retry, and Dismiss when the page gives it. */
export type AlertActionsProps = Readonly<{ onRetry: () => void; onDismiss?: () => void }>;

/** The props of the Dismiss button, which runs the page's own dismissal. */
export type DismissButtonProps = Readonly<{ onDismiss: () => void }>;
