import { toast } from 'sonner';

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path below.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Copies text and always tells the user how it went. */
export async function copyWithToast(text: string, what: string) {
  const ok = await writeClipboard(text);
  if (ok) toast.success('Copied', { description: what });
  else
    toast.error("Couldn’t copy", {
      description: 'Your browser blocked clipboard access. Allow clipboard access for this site in your browser settings, then try again.',
    });
}
