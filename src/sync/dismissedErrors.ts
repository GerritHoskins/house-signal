/**
 * Background sync retries every 30 seconds and reports the same failure each time. Once a person
 * has dismissed that message, it stays away until the cause changes: a different failure, a
 * sync that succeeds, or a sync they ask for themselves.
 */
export function createDismissedErrors() {
  let dismissed: string | null = null;
  return {
    /** Call with the message on screen when it is dismissed. */
    dismiss(message: string | null): void { if (message) dismissed = message; },
    reset(): void { dismissed = null; },
    shows(message: string): boolean { return message !== dismissed; },
  };
}
