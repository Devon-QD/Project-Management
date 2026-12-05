/** True when an error came from a page built by an older deployment. */
export function isStaleBuildError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /Server Action .*(was not found|Failed to find)|Failed to find Server Action|older or newer deployment/i.test(
    message
  );
}
