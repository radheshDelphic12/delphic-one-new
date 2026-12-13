import test from 'node:test';
import assert from 'node:assert/strict';
import { safeReturnPath } from './returnTo.js';

test('a path of this app is kept, with its query', () => {
  assert.equal(safeReturnPath('/sign-documents?doc=3d5e34f3-ecc0-4b7f-a3b3-f508d2e8952e'), '/sign-documents?doc=3d5e34f3-ecc0-4b7f-a3b3-f508d2e8952e');
  assert.equal(safeReturnPath('/people?section=documents&doc=sign'), '/people?section=documents&doc=sign');
});

test('another site, a protocol-relative link, the login page and junk are refused', () => {
  for (const bad of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', '/login', '/login?x=1', '', null, undefined, 42, `/${'a'.repeat(600)}`]) {
    assert.equal(safeReturnPath(bad), null, String(bad).slice(0, 30));
  }
});
