import { connect } from "node:tls";

/**
 * The certificate an https:// server shows: its SHA-256 fingerprint ("AB:CD:...", as the server's Settings show it)
 * and whether the system trusts it for that name. Read with a handshake that sends nothing. Null when unreachable.
 */
export function certificateOf(url: string): Promise<{ fingerprint: string; trusted: boolean } | null> {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const isIp = /^[\d.]+$|:/.test(host);
  return new Promise((resolve) => {
    const socket = connect({ host, port: Number(u.port) || 443, servername: isIp ? undefined : host, rejectUnauthorized: false }, () => {
      const cert = socket.getPeerCertificate();
      socket.destroy();
      resolve(cert?.fingerprint256 ? { fingerprint: cert.fingerprint256, trusted: socket.authorized } : null);
    });
    socket.setTimeout(8000, () => {
      socket.destroy();
      resolve(null);
    });
    socket.on("error", () => resolve(null));
  });
}

/** Electron's Certificate.fingerprint ("sha256/<base64>") as "AB:CD:...". */
export function fromElectron(fingerprint: string): string {
  if (!fingerprint.startsWith("sha256/")) return "";
  const hex = Buffer.from(fingerprint.slice("sha256/".length), "base64").toString("hex").toUpperCase();
  return hex.match(/../g)?.join(":") ?? "";
}
