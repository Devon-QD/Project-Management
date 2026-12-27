/** Next.js keeps an error's own digest, so the browser can recognise this one. */
export const NOT_SAVED_DIGEST = "PMTU_NOT_SAVED";

export const NOT_SAVED_TITLE = "Your last change isn't saved yet";
/** The change stays in the server's memory and is retried, so don't invite a second copy. */
export const NOT_SAVED_TEXT =
  "The database didn't accept it. The app keeps trying. Refresh in a minute and check before you enter it again.";

/** A save the database did not take. The server log says why. */
export class NotSavedError extends Error {
  readonly digest = NOT_SAVED_DIGEST;
  constructor(readonly collections: string[]) {
    super(`Not saved to the database: ${collections.join(", ")}`);
    this.name = "NotSavedError";
  }
}

export function isNotSavedError(error: unknown) {
  return (error as { digest?: unknown } | null)?.digest === NOT_SAVED_DIGEST;
}
