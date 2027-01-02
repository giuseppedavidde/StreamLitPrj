import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APPS } from '../apps.mjs';
import { fileProblems, hasSecret } from '../vsix.mjs';

const BUDGET_LIST = [
  ...APPS.budget.files,
  'extension/dist/pdfjs/cmaps/Adobe-Japan1-0.bcmap',
  'extension/dist/pdfjs/standard_fonts/FoxitSerif.pfb',
];

test('accepts the exact list of Portfolio Reader', () => {
  assert.deepEqual(fileProblems([...APPS.portfolio.files], APPS.portfolio), []);
});

test('accepts the list of Budget App with one file in each folder', () => {
  assert.deepEqual(fileProblems(BUDGET_LIST, APPS.budget), []);
});

test('refuses each file that is not permitted', () => {
  const names = [
    'extension/budget.db', 'extension/dist/media/examples/a.csv', 'extension/.env', 'extension/token.json',
    'extension/.claude/settings.json', 'extension/src/a.ts', 'extension/dist/extension.js.map',
    'extension/dist/pdfjs/cmaps/a.db',
  ];
  for (const name of names) {
    assert.deepEqual(fileProblems([...BUDGET_LIST, name], APPS.budget), [`unexpected file: ${name}`]);
  }
});

test('reports a missing file', () => {
  const name = 'extension/dist/media/plotly.min.js';
  assert.deepEqual(fileProblems(BUDGET_LIST.filter((item) => item !== name), APPS.budget), [`missing file: ${name}`]);
});

test('reports an empty folder', () => {
  const problems = fileProblems(BUDGET_LIST.filter((name) => !name.endsWith('.bcmap')), APPS.budget);
  assert.deepEqual(problems, [`empty folder: ${APPS.budget.folders[0]}`]);
});

test('finds a real-looking secret and not a short placeholder', () => {
  assert.equal(hasSecret(`token ghp_${'a'.repeat(36)}`), true);
  assert.equal(hasSecret('placeholder: github_pat_…'), false);
});
