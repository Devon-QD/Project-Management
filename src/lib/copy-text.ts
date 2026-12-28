/**
 * Copy text to the clipboard; true when it was copied. `navigator.clipboard`
 * is missing on plain http (LAN installs), so fall back to copying a
 * temporary selection, which still works there.
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Refused (permission or focus): try the selection instead.
    }
  }
  const back = document.activeElement as HTMLElement | null;
  const box = document.createElement("textarea");
  box.value = text;
  box.readOnly = true;
  box.style.position = "fixed";
  box.style.opacity = "0";
  // Beside the button, so a dialog's focus trap lets it take focus.
  (back?.parentElement ?? document.body).appendChild(box);
  try {
    box.focus({ preventScroll: true });
    box.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    box.remove();
    back?.focus({ preventScroll: true });
  }
}
