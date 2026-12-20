import { X509Certificate, generateKeyPairSync, randomBytes, sign } from "node:crypto";

// A self-signed certificate for the desktop app's server on the home network (Settings > This computer as a server):
// HTTPS without Caddy or a domain. Nobody vouches for it, so Musikava's apps accept it by its fingerprint, which
// Settings shows and the app asks to confirm the first time it connects. ECDSA P-256, signed with SHA-256, built
// here in DER (node:crypto signs and parses certificates but doesn't build them).

const YEARS = 20;

/** A DER element: tag, length, contents. */
function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const n = body.length;
  const length = n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), length, body]);
}

const seq = (...parts: Buffer[]) => der(0x30, ...parts);

function oid(dotted: string): Buffer {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const bytes = [a! * 40 + b!];
  for (const v of rest) {
    const chunk = [v & 0x7f];
    for (let x = v >> 7; x > 0; x >>= 7) chunk.unshift((x & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return der(0x06, Buffer.from(bytes));
}

/** UTCTime (YYMMDDHHMMSSZ) up to 2049, GeneralizedTime (YYYYMMDDHHMMSSZ) after, as X.509 wants. */
function time(d: Date): Buffer {
  const digits = d.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return d.getUTCFullYear() < 2050 ? der(0x17, Buffer.from(digits.slice(2) + "Z")) : der(0x18, Buffer.from(digits + "Z"));
}

const name = (cn: string) => seq(der(0x31, seq(oid("2.5.4.3"), der(0x0c, Buffer.from(cn, "utf8")))));

function ipBytes(ip: string): Buffer | null {
  const parts = ip.split(".").map(Number);
  return parts.length === 4 && parts.every((p) => Number.isInteger(p) && p >= 0 && p <= 255) ? Buffer.from(parts) : null;
}

export interface SelfCert {
  key: string;
  cert: string;
  /** SHA-256 of the certificate, "AB:CD:...", as Node and the apps show it. */
  fingerprint: string;
}

/** A new key and certificate for these names and IPv4 addresses (the computer's, for browsers that look). */
export function selfSignedCert(names: string[], ips: string[], now = new Date()): SelfCert {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ecdsaSha256 = seq(oid("1.2.840.10045.4.3.2"));
  const serial = randomBytes(16);
  serial[0]! &= 0x7f; // positive
  serial[0]! |= 0x40; // and no leading zero byte needed
  const until = new Date(now);
  until.setUTCFullYear(until.getUTCFullYear() + YEARS);
  const altNames = [
    ...names.map((n) => der(0x82, Buffer.from(n, "ascii"))),
    ...ips.map(ipBytes).filter((b): b is Buffer => !!b).map((b) => der(0x87, b)),
  ];
  const extensions = der(
    0xa3,
    seq(
      seq(oid("2.5.29.17"), der(0x04, seq(...altNames))),
      // Not an authority: it can't vouch for other certificates.
      seq(oid("2.5.29.19"), der(0x01, Buffer.from([0xff])), der(0x04, seq())),
    ),
  );
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, serial),
    ecdsaSha256,
    name("Musikava"),
    seq(time(now), time(until)),
    name("Musikava"),
    publicKey.export({ type: "spki", format: "der" }),
    extensions,
  );
  const signature = sign("sha256", tbs, privateKey);
  const body = seq(tbs, ecdsaSha256, der(0x03, Buffer.from([0]), signature));
  const cert = `-----BEGIN CERTIFICATE-----\n${body.toString("base64").replace(/.{64}/g, "$&\n").trimEnd()}\n-----END CERTIFICATE-----\n`;
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    cert,
    fingerprint: new X509Certificate(cert).fingerprint256,
  };
}
