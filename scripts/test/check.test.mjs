import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installErrors } from '../check.mjs';

const lock = { packages: { '': { version: '1.0.0' }, 'node_modules/a': { version: '1.0.0' }, 'node_modules/b': { version: '2.0.0', optional: true } } };
const installed = (packages) => ({ packages });

test('accepts equal versions', () => {
  assert.deepEqual(installErrors(lock, installed({ 'node_modules/a': { version: '1.0.0' }, 'node_modules/b': { version: '2.0.0' } })), []);
});

test('reports a different version', () => {
  assert.equal(installErrors(lock, installed({ 'node_modules/a': { version: '1.0.1' } })).length, 1);
});

test('reports an absent package', () => {
  assert.deepEqual(installErrors(lock, installed({})), ['node_modules/a is not installed']);
});

test('accepts an absent optional package', () => {
  assert.deepEqual(installErrors(lock, installed({ 'node_modules/a': { version: '1.0.0' } })), []);
});
