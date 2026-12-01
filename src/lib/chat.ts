// Chat history rules shared by the chat route and its tests (Technical Design section 3, R5 #7).

export type StoredMessage = { id: string; role: string };

/**
 * Adds the incoming message to the stored history. After a stop card's addToolOutput, the browser
 * sends the *same* assistant message again, now carrying the tool result: it replaces the stored
 * message with that id instead of being appended, so the model never sees the tool call twice.
 */
export function mergeIncoming<T extends StoredMessage>(history: T[], incoming: T): T[] {
  const index = history.findIndex((m) => m.id === incoming.id);
  if (index === -1) return [...history, incoming];
  return [...history.slice(0, index), incoming, ...history.slice(index + 1)];
}

/** The id the response should be written under: continue the last assistant message, or start a new one. */
export function responseMessageId(messages: StoredMessage[], newId: () => string): string {
  const last = messages.at(-1);
  return last?.role === "assistant" ? last.id : newId();
}
