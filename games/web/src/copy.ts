/** Copies text, falling back to the older command where in-app browsers refuse the clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  // The old command needs the tap that is still in progress, so it goes first.
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  document.body.appendChild(field);
  field.select();
  field.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    /* fall through to the clipboard API */
  }
  field.remove();
  if (copied) return true;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
