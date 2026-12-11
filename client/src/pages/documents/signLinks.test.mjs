import test from 'node:test';
import assert from 'node:assert/strict';
import { isRequestId, withoutRequestId } from './signLinks.js';

test('the tab name is not a document id, so opening the Sign tab keeps it', () => {
  assert.equal(isRequestId('sign'), false);
  assert.equal(isRequestId(null), false);
  assert.equal(isRequestId('3f2b8c1e-9a4d-4f6b-8e2a-1c5d7f9b0a34'), true);
});

test('after an email link opens its document the page stays on the Sign tab', () => {
  assert.equal(withoutRequestId('section=documents&doc=3f2b8c1e-9a4d-4f6b-8e2a-1c5d7f9b0a34').toString(), 'section=documents&doc=sign');
  assert.equal(withoutRequestId('doc=3f2b8c1e-9a4d-4f6b-8e2a-1c5d7f9b0a34').toString(), '');
});
