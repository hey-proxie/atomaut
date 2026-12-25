/** What a provider declares it can do: whether it speaks the text it sends. */
export type ProviderCapabilities = { spoken?: boolean; };

/** The options of the spoken persona: whether the provider acknowledges each message aloud itself. */
export type PersonaOptions = { acknowledges: boolean; };

/** A message that carries text. */
export type TextMessage = { text: string; };

/** A function that sends one message, and gives back what the send gives. */
export type MessageSender<Message, Sent> = (message: Message) => Sent;
