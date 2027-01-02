import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  changelogErrors, checkListErrors, contractErrors, fixedNameErrors, idErrors, privateFileErrors, settingErrors, versionErrors,
} from '../validate.mjs';

const lock = (version, own = version) => ({ version, packages: { '': { version: own } } });

test('versionErrors', () => {
  assert.deepEqual(versionErrors({ version: '1.2.3' }, lock('1.2.3')), []);
  assert.equal(versionErrors({ version: '1.2.4' }, lock('1.2.3')).length, 2);
  assert.equal(versionErrors({ version: '1.2.3' }, lock('1.2.3', '1.2.2')).length, 1);
  assert.equal(versionErrors({ version: '1.2' }, lock('1.2')).length, 1);
});

test('changelogErrors accepts both orders', () => {
  assert.deepEqual(changelogErrors('# C\n\n## 0.10.0\n\n- b\n\n## 0.9.0\n\n- a\n', '0.10.0', 'first'), []);
  assert.deepEqual(changelogErrors('## 0.9.0\n\n- a\n\n## 0.10.0\n\n- b\n', '0.10.0', 'last'), []);
});

test('changelogErrors refuses a wrong section', () => {
  const atWrongEnd = '## 1.1.0\n\n- b\n\n## 1.0.0\n\n- a\n';
  assert.notDeepEqual(changelogErrors(atWrongEnd, '1.1.0', 'last'), []);
  assert.notDeepEqual(changelogErrors('## 1.0.0\n\n- a\n\n## 1.1.0\n\n- b\n', '1.1.0', 'first'), []);
  assert.notDeepEqual(changelogErrors('## 1.0.0\n\n- a\n\n## 1.0.0\n\n- a\n', '1.0.0', 'first'), []);
  assert.notDeepEqual(changelogErrors('## 1.0.0\n\n- a\n', '1.1.0', 'first'), []);
  assert.notDeepEqual(changelogErrors('## 1.1.0\n\ntext\n\n## 1.0.0\n\n- a\n', '1.1.0', 'first'), []);
});

const manifest = (when = 'activeWebviewPanelId == app.panel', menuCommand = 'app.open') => ({
  activationEvents: ['onView:app.view', 'onCommand:app.open'],
  contributes: {
    commands: [{ command: 'app.open' }],
    menus: { 'editor/title': [{ command: menuCommand, when }] },
    views: { app: [{ id: 'app.view' }] },
  },
});

test('idErrors', () => {
  const source = "register('app.open'); view('app.view'); panel(\"app.panel\");";
  assert.deepEqual(idErrors(manifest(), source), []);
  assert.equal(idErrors(manifest(), "register('app.opened'); view('app.view'); panel('app.panel');").length, 1);
  assert.equal(idErrors(manifest('activeWebviewPanelId == app.other'), source).length, 1);
  assert.equal(idErrors(manifest(undefined, 'app.gone'), source).length, 1);
  const hidden = `${source} registerCommand('app.hidden', x);`;
  assert.equal(idErrors(manifest(), hidden).length, 1);
  assert.deepEqual(idErrors(manifest(), hidden, ['app.hidden']), []);
});

const settings = (...keys) => ({ contributes: { configuration: { properties: Object.fromEntries(keys.map((key) => [key, {}])) } } });

test('settingErrors', () => {
  const pkgs = {
    budget: settings('budgetApp.dbPath'),
    portfolio: settings('portfolioReader.csvPath', 'portfolioReader.aliases'),
  };
  const sources = {
    budget: "config().get<string>('dbPath'); portfolio.get<string>('csvPath');",
    portfolio: "this.config().get<Record<string, string>>('aliases')",
  };
  assert.deepEqual(settingErrors(pkgs, sources), []);
  assert.equal(settingErrors(pkgs, { ...sources, portfolio: "getConfig<string>('renamed')" }).length, 1);
  assert.equal(settingErrors(pkgs, { ...sources, budget: "config().get<string>('dbPath'); portfolio.get<string>('gone');" }).length, 1);
  assert.equal(settingErrors(pkgs, { ...sources, budget: "config().get<string>('dbPath');" }).length, 1);
});

test('contractErrors', () => {
  const budget = "executeCommand('portfolioReader.refreshSummary'); getConfiguration('portfolioReader')";
  assert.deepEqual(contractErrors(budget, "registerCommand('portfolioReader.refreshSummary')"), []);
  assert.equal(contractErrors(budget, "registerCommand('portfolioReader.refresh')").length, 1);
});

test('privateFileErrors', () => {
  assert.deepEqual(privateFileErrors(['a.mjs', 'x/.env.example', 'x/env.ts', 'keys.md']), []);
  const names = [
    'a.db', 'x/a.sqlite', 'a.sqlite3', 'a.CSV', 'a.db.bak', 'a.pem', 'a.key', 'x/a.vsix', '.env', 'x/.env.local',
  ];
  assert.equal(privateFileErrors(names).length, names.length);
});

test('checkListErrors', () => {
  const scripts = { typecheck: '', test: '', 'smoke:web': '', build: '', 'test:e2e': '' };
  assert.deepEqual(checkListErrors(scripts, ['typecheck', 'test', 'smoke:web']), []);
  assert.equal(checkListErrors(scripts, ['typecheck', 'test']).length, 1);
});

test('fixedNameErrors', () => {
  assert.deepEqual(fixedNameErrors({ 'README.md': 'app-<version>.vsix' }, 'app'), []);
  assert.equal(fixedNameErrors({ 'README.md': 'code --install-extension ../app-0.6.1.vsix' }, 'app').length, 1);
});
