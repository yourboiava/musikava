import { desktop } from "./desktop";

// Saving and sharing the way a browser does it, and the desktop app (its page for this computer, a server's page, and
// its own client for a server: native/api.ts uses these there).

/** Saves a text file the way this platform does it: a browser download (the desktop app shows "Save as"). */
export async function saveFile(name: string, text: string) {
  // The desktop apps: their own "Save as" (the light one's engine ignores a page's download). Older builds fall back.
  const save = desktop?.share?.save;
  if (save) {
    const r = await save(name, new TextEncoder().encode(text));
    if (!("error" in r)) return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Shares a link: the system's share sheet where the browser has one (not in the desktop app), otherwise copied.
 * Called straight from a click: the share sheet needs it.
 */
export async function shareLink(title: string, url: string): Promise<"shared" | "copied" | "cancelled"> {
  if (!desktop && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  await copyLink(url);
  return "copied";
}

/** Whether a link can go to another app (the system's share sheet): otherwise sharing copies it. */
export const hasShareSheet = (): boolean => !desktop && typeof navigator.share === "function";

/** Copies a link. */
export async function copyLink(url: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(url);
    return;
  }
  // http, where the clipboard API isn't there.
  const area = Object.assign(document.createElement("textarea"), { value: url, readOnly: true });
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("copy");
}

/** What a share came to: the share sheet, a file saved (downloaded, or where the person said), the clipboard, nothing. */
export type ShareResult = "shared" | "saved" | "copied" | "cancelled";

/** The browser can only open the share sheet straight from a tap: a file that took a while to make needs another one. */
export function shareNeedsTap(): boolean {
  if (desktop || typeof navigator.share !== "function") return false;
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return activation ? !activation.isActive : false;
}

/**
 * Shares a file (Rewind's video, the report): the share sheet where the browser has one with files; in the desktop
 * app, saved where the person says and shown in its folder (to drag into a chat); otherwise downloaded.
 */
export async function shareFile(blob: Blob, name: string, title: string): Promise<ShareResult> {
  const file = new File([blob], name, { type: blob.type });
  if (desktop?.share) {
    const r = await desktop.share.save(name, new Uint8Array(await blob.arrayBuffer()));
    if ("path" in r) return "saved";
    if ("cancelled" in r) return "cancelled";
    throw new Error(r.error);
  }
  if (!desktop && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "saved";
}

/**
 * Shares a picture (the listening report): in the desktop app copied as a picture (Ctrl+V in Paint or a chat; the
 * toast offers to save it too); elsewhere as shareFile.
 */
export async function shareImage(blob: Blob, name: string, title: string): Promise<ShareResult> {
  if (desktop?.share && (await desktop.share.copyImage(new Uint8Array(await blob.arrayBuffer())))) return "copied";
  return shareFile(blob, name, title);
}
