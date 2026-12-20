import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { connect } from "node:tls";
import { test } from "node:test";
import { selfSignedCert } from "../src/selfCert.js";

test("a self-signed certificate Node reads, signed by its own key, with the names asked", () => {
  const c = selfSignedCert(["localhost"], ["127.0.0.1", "192.168.1.20"], new Date("2026-12-20T12:00:00Z"));
  const x = new X509Certificate(c.cert);
  assert.equal(x.subject, "CN=Musikava");
  assert.equal(x.issuer, "CN=Musikava");
  assert.ok(x.verify(x.publicKey), "signed by its own key");
  assert.equal(x.subjectAltName, "DNS:localhost, IP Address:127.0.0.1, IP Address:192.168.1.20");
  assert.equal(x.ca, false);
  assert.equal(new Date(x.validFrom).toISOString(), "2026-12-20T12:00:00.000Z");
  assert.equal(new Date(x.validTo).getUTCFullYear(), 2046);
  assert.equal(c.fingerprint, x.fingerprint256);
});

test("dates past 2049 are written as X.509 wants them", () => {
  const x = new X509Certificate(selfSignedCert(["localhost"], [], new Date("2040-01-01T00:00:00Z")).cert);
  assert.equal(new Date(x.validTo).toISOString(), "2060-01-01T00:00:00.000Z");
});

test("an HTTPS server serves with it, and a client sees the same fingerprint", async () => {
  const c = selfSignedCert(["localhost"], ["127.0.0.1"]);
  const server = createServer({ key: c.key, cert: c.cert }, (_req, res) => res.end("ok"));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as AddressInfo;
  try {
    const seen = await new Promise<string>((ok, fail) => {
      const socket = connect({ host: "127.0.0.1", port, rejectUnauthorized: false }, () => {
        ok(socket.getPeerX509Certificate()!.fingerprint256);
        socket.end();
      });
      socket.on("error", fail);
    });
    assert.equal(seen, c.fingerprint);
  } finally {
    server.close();
  }
});
