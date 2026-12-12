import * as vscode from 'vscode';
import { BudgetService } from './core/budgetService';
import { createVscodePlatform } from './platform/vscodePlatform';

export class BudgetAppService extends BudgetService implements vscode.Disposable {
  constructor(context: vscode.ExtensionContext, extensionPath: string, output: vscode.OutputChannel) {
    super(createVscodePlatform(context, extensionPath, output));
  }
}
