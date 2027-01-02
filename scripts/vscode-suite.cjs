/** Tests in the extension host of a real VS Code. `vscode-test.mjs` starts them. */
const assert = require('node:assert/strict');
const { existsSync, statSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const vscode = require('vscode');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function waitFor(what, test, ms = 30_000) {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await sleep(200);
  }
}

exports.run = async () => {
  const spec = JSON.parse(process.env.APP_TEST_SPEC);
  const passed = [];
  const step = async (name, body) => {
    await body();
    passed.push(name);
    writeFileSync(spec.result, JSON.stringify({ done: false, passed }));
  };
  const appTabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith(`${spec.section}.panel`));
  const clickIcon = () => vscode.commands.executeCommand(`workbench.view.extension.${spec.section}`);
  const extension = vscode.extensions.getExtension(spec.id);

  await step('uses only the temporary home', () => assert.equal(homedir(), spec.home));
  await step('activates the packaged version', async () => {
    assert.ok(extension, `${spec.id} is not loaded`);
    assert.equal(extension.extensionPath, spec.extensionPath);
    assert.equal(extension.packageJSON.version, spec.version);
    await extension.activate();
  });
  await step('registers each command of the manifest', async () => {
    const known = new Set(await vscode.commands.getCommands(true));
    const missing = extension.packageJSON.contributes.commands.map((item) => item.command).filter((id) => !known.has(id));
    assert.deepEqual(missing, []);
  });
  await step('opens one tab on a click on the Activity Bar icon', async () => {
    await clickIcon();
    await waitFor('the tab', () => appTabs().length === 1);
  });
  // The open command waits 5 seconds if the page sends no `ready` message.
  await step('runs the script of the page', () => waitFor('the page', async () => {
    const start = Date.now();
    await vscode.commands.executeCommand(spec.openCommand);
    return Date.now() - start < 4000;
  }, 60_000));
  if (spec.database) {
    await step('creates the database', () => waitFor('the database', () => existsSync(spec.database) && statSync(spec.database).size > 0));
  }
  await step('opens the tab again after a close', async () => {
    await vscode.window.tabGroups.close(appTabs());
    await waitFor('the closed tab', () => appTabs().length === 0);
    await clickIcon();
    await waitFor('the new tab', () => appTabs().length === 1);
  });
  writeFileSync(spec.result, JSON.stringify({ done: true, passed }));
};
