import { getT } from "../i18n";
import { ApiError, type Connection, type MusikavaApi } from "./apiTypes";
import { desktop } from "./desktop";

/**
 * Settings > Server in the desktop app: this computer's library, or a Musikava server (the app starts over there). Used
 * by its page for this computer (lib/api.ts) and by its own client for a server (native/api.ts).
 */
export function desktopConnection(
  connect: NonNullable<NonNullable<typeof desktop>["connect"]>,
  localLibrary: NonNullable<typeof desktop>["localLibrary"],
  api: Pick<MusikavaApi, "logout" | "importLibrary">,
): Connection {
  const server = desktop?.server ?? null;
  return {
    mode: server ? "server" : "device",
    url: server ?? desktop?.lastServer ?? "",

    async connect(input) {
      const t = getT();
      const result = await connect(input);
      if ("error" in result) {
        if (result.error === "cancelled") return;
        throw new ApiError(400, result.error === "invalid" ? t.server.invalidAddress : t.server.unreachable);
      }
    },

    async useDevice() {
      // Sign out of the server first, so the session doesn't linger there.
      if (server) await Promise.race([api.logout(), new Promise((r) => setTimeout(r, 5000))]).catch(() => {});
      await connect(null);
    },

    async uploadLocalLibrary() {
      const library = await localLibrary?.();
      if (!library) throw new ApiError(404, getT().server.nothingToCopy);
      return api.importLibrary({ format: "musikava-backup", version: 1, exportedAt: new Date().toISOString(), library }, "merge");
    },
  };
}
