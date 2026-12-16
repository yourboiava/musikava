import assert from "node:assert/strict";
import { test } from "node:test";
import { bypassList, parseWinHttp, pickServer } from "../src/netProxy.js";

/** WinHTTP's REG_BINARY as `reg query` prints it. */
function winhttp(flags: number, server: string, bypass: string): string {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const s = (t: string) => Buffer.concat([u32(t.length), Buffer.from(t, "latin1")]);
  return Buffer.concat([u32(0x18), u32(7), u32(flags), s(server), s(bypass)]).toString("hex").toUpperCase();
}

test("WinHTTP: netsh winhttp set proxy, with its bypass list", () => {
  assert.deepEqual(parseWinHttp(winhttp(3, "proxy.corp:8080", "<local>;*.corp")), {
    url: "proxy.corp:8080",
    bypass: "<local>;*.corp",
  });
});

test("WinHTTP: direct (netsh winhttp reset proxy) is no proxy", () => {
  assert.equal(parseWinHttp("1800000000000000010000000000000000000000"), null);
  assert.equal(parseWinHttp(""), null);
});

test("one server per protocol: the HTTPS one, else HTTP, never SOCKS alone", () => {
  assert.equal(pickServer("proxy:3128"), "proxy:3128");
  assert.equal(pickServer("http=a:80;https=b:443;socks=c:1080"), "b:443");
  assert.equal(pickServer("http=a:80;socks=c:1080"), "a:80");
  assert.equal(pickServer("socks=c:1080"), null);
});

test("bypass list: names and addresses kept, what Node can't match left out", () => {
  assert.deepEqual(bypassList("<local>;*.corp;10.*;intranet;192.168.1.5"), [".corp", "intranet", "192.168.1.5"]);
  assert.deepEqual(bypassList("localhost, .lan"), ["localhost", ".lan"]);
});
