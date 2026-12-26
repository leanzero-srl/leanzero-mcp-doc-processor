import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import argon2 from "argon2";

// A key pays for argon2 once; revoking or rotating it still counts at once (src/auth.js verifiedTokens).
const dir = mkdtempSync(path.join(os.tmpdir(), "dp-verified-"));
process.env.DATA_DIR = dir;
let auth;
const spy = mock.method(argon2, "verify");
const calls = () => spy.mock.callCount();
const reset = () => spy.mock.resetCalls();
const who = async (token) => (await auth.verifyTenantToken(token))?.id ?? null;

const keys = ['first', 'second', 'last'];
const file = path.join(dir, 'tenants.json');
let hashes;
const record = (name, extra = {}) => ({ displayName: name, bearerHash: hashes[name], expiringHashes: [], createdAt: '', lastUsedAt: null, ...extra });
const store = (tenants) => { writeFileSync(file, JSON.stringify(tenants)); auth.invalidateTenantsCache(); };
const all = () => Object.fromEntries(keys.map((k) => [k, record(k)]));

before(async () => {
  hashes = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await argon2.hash(k)])));
  auth = await import("../src/auth.js");
});
beforeEach(reset);
after(() => rmSync(dir, { recursive: true, force: true }));

test('a key that passed once is not hashed again, whatever its position', async () => {
  store(all());
  assert.equal((await who('last')), 'last');
  assert.equal(calls(), keys.length);
  reset();
  assert.equal((await who('last')), 'last');
  assert.equal(calls(), 0);
});

test('a remembered key is refused as soon as it is revoked, and works again if restored', async () => {
  store(all());
  assert.equal((await who('last')), 'last');
  const { last, ...rest } = all();
  store(rest);
  assert.equal((await who('last')), null);
  store({ ...rest, last });
  assert.equal((await who('last')), 'last');
});

test('a rotated key works until its grace ends, then is refused', async () => {
  const rotated = (expiresAt) => ({ last: record('last', { bearerHash: hashes.first, expiringHashes: [{ hash: hashes.last, expiresAt }] }) });
  store(rotated(Number.MAX_SAFE_INTEGER));
  assert.equal((await who('last')), 'last');
  store(rotated(0));
  assert.equal((await who('last')), null);
  assert.equal((await who('first')), 'last');
});

test('a wrong key is refused every time and never remembered', async () => {
  store(all());
  assert.equal((await who('wrong')), null);
  assert.equal((await who('last')), 'last');
  assert.equal((await who('wrong')), null);
});
