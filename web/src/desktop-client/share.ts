/**
 * @capacitor/share in the Windows app's client: there is no share sheet, so the link (or the text) goes to the
 * clipboard; a file can't be shared, and the caller saves it instead (it handles the error).
 */
export const Share = {
  async share(o: { title?: string; text?: string; url?: string; files?: string[] }) {
    if (o.files?.length) throw new Error("Sharing files isn't available here.");
    await navigator.clipboard.writeText(o.url ?? o.text ?? "");
    return {};
  },
  canShare: async () => ({ value: false }),
};
