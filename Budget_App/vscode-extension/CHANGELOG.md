# Changelog

## 0.1.0

- Initial VS Code extension release.
- SQLite data layer on sql.js with backups, CSV export/migration and merchant seeding.
- Plotly dashboard with patrimony forecast, run-rate, statistics, waterfall,
  benchmark, heatmap, category trend and YoY comparison.
- Gestione Dati editor: monthly budget, budget targets, merchant mapping.
- Gestione Mese: PDF/CSV bank import, hybrid and llm_only AI classification,
  review table, incremental save and manual month entry.
- Streaming AI assistant with budget data context and markdown rendering.
- Multi-provider AI configuration (OpenCode CLI, Gemini, Groq, Ollama, OpenRouter, Puter)
  with SecretStorage keys and `.env` fallback.
- Optional GitHub cloud backup/restore.

## 0.2.0

- The UI now lives in the Activity Bar as a dedicated view container with a
  single `Budget` webview, in the same style as IBKR Portfolio History and
  Trade Assistant.
- Removed the editor-area webview panel; commands focus the Activity Bar view.
- Added the `Budget: Open AI Assistant` command.
- Added view title actions for import and navigation.

## 0.3.0

- OpenCode Go model list is now discovered live from
  `https://opencode.ai/zen/go/v1/models` and merged with the static catalog.
  The static catalog is refreshed to the current 30 models.
- Model list cache is 5 minutes; `refreshAll` forces a new fetch.
- Cloud Sync can seed the local database from the remote CSV (`Budget: CSV iniziale`).
- `Restore` falls back to the CSV seed when the remote DB file is missing.
- Empty database plus enabled cloud sync imports the CSV automatically on first open.
- Default cloud paths point to `giuseppedavidde/StreamLitPrj`, `Budget_App/budget.db`
  and `Budget_App/budget_database.csv`.

## 0.3.1

- The remote CSV is read without a GitHub token for public repositories
  (`raw.githubusercontent.com`), so the seed works out of the box.
- The automatic CSV seed runs when the local database is empty and a cloud
  repository is configured. It does not depend on the cloud toggle or the token.
- The seed never overwrites a database that already contains rows.
- Renamed the button to `Scarica CSV`.
- A cloud repository written with a trailing folder (`owner/repo/Budget_App`) is
  normalized automatically: the extra segment moves into the DB and CSV paths.

## 0.4.0

- Fix: `Conferma e Salva nel Database` was blocked when the webview dialog was
  unavailable. The save now uses an in-webview two-click confirmation.
  Same fix for the cloud `Restore` action.
- Review results are cumulative: a new CSV or PDF adds rows to the pending
  review until you save. Row indices are preserved.
- After a save the extension selects the imported month in the sidebar,
  reloads the transactions and re-renders the whole UI.
- `Gestione Mese` defaults to the newest month in the database, not to today.
- The manual month form detects an existing month by name or month number and
  shows a read-only table with the current values.

## 0.5.0

- New AI provider `anthropic` (Anthropic Claude) through the official SDK `@anthropic-ai/sdk`, bundled by esbuild.
- Models: `claude-opus-5-5` (default), `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2`.
- Key from SecretStorage, `.env` or the environment (`ANTHROPIC_API_KEY`). The SDK can also use `ANTHROPIC_AUTH_TOKEN` or the `ant auth login` profile.
- Server-side refusal fallback for Opus, Sonnet and Fable. Clear messages for refusal, authentication errors (401), rate limits (429) and other API errors.

## 0.6.0

- Version `0.6.0` deletes the provider `anthropic` (API key, SDK `@anthropic-ai/sdk`). The provider `claudecode` replaces it. The SDK is no longer a dependency.
- New AI provider `claudecode` (Claude Code CLI) that uses the Claude subscription, no API key, no pay-per-token charges.
- Models `sonnet` (default), `opus`, `haiku`, `fable`.
- Env stripping of API billing variables, and a guard that stops the request if the CLI reports an API key source.
- No tools, no session persistence, safe mode, restricted mode, no MCP servers, temp working directory.
- New setting `budgetApp.claudeCode.path`.
- Clear Italian errors: CLI not found, not signed in, usage limit reached, timeout, exit code with stderr.

## 0.6.1

- Dashboard charts are easier to read on the dark theme: dark hover tooltips with light text, a faint dotted hover line, readable axis fonts and automatic margins.
- Monthly x-axes show one label for each month (fewer labels for long periods), with no repeated labels.
- `Evoluzione Patrimonio`: the right axis is no longer cut, and the future monthly bars stay under the projection line.
- Waterfall, benchmark and donut charts show short category names. The full name is in the tooltip.
- The donut shows a percent only for slices of 4% or more.
- The gauge `Risparmio Mensile %` shows the full scale from `-100` to `100`.
- The card `📅 Mese selezionato` is now directly after `🎛️ Filtri`.

## 0.7.0

- The card `🍩 Breakdown Spese e dettaglio` is now directly before `📊 Statistiche Patrimonio`.
- You can drag the dashboard cards with the handle `⠿` in the card header to change their order. A line shows where the card will go.
- The extension saves the card order. The order stays after a refresh and after a VS Code restart.
- New button `↺ Ordine predefinito` in the dashboard header sets the default order again.

## 0.8.0

- New default data repository for cloud sync: `giuseppedavidde/Data_for_Analysis` (private). The budget data no longer lives in the public repository `giuseppedavidde/StreamLitPrj`. Change `budgetApp.cloud.repo` if you use another repository.
- A private repository needs the GitHub token also for read access. If the anonymous CSV read returns `404` or `401`, the message tells you to save a token.
- New web app (GitHub Pages) from the same source as the extension: Dashboard, Gestione Dati, Gestione Mese and AI import. No AI chat.
- New provider `puterjs` (Puter.js, no API key) for the web app. The web app also has Gemini, Groq and OpenRouter.
- Internal: a platform layer (`src/core`, `src/platform`, `src/web`) replaces the direct use of `vscode` and `node:fs` in the shared code. `iconv-lite` is no longer a dependency. The extension behavior does not change.

## 0.9.0

- The dashboard follows the light or dark theme of VS Code. Light themes are now readable.
- The heatmap goes from green (low spend) to red (high spend).
- New animated band at the top: total wealth (investments included), liquidity and investments, savings-rate ring, and changes against the previous month, one year ago and the record. It replaces the card `💎 Patrimonio e investimenti`.
- Fix: the runway no longer subtracts the investments two times when the filter `Investimenti` is on.
- New card `🔎 Cosa è cambiato`: up to five short sentences about the selected month.
- New money-flow (Sankey) chart in the card `🌊 Flusso del denaro`, for the selected month or the selected time window. The waterfall is the second tab.
- New developer command `npm run preview`: the dashboard in a browser with synthetic data.

## 0.10.0

- The AI chat receives a short summary of the investment portfolio from Portfolio Reader (0.5.0 or later).
- New checkbox in the chat page and new setting `budgetApp.portfolio.enabled` (default `true`).
- The chat page shows the date of the portfolio data, and a warning if the data is old or missing.

## 0.11.0

- The Activity Bar icon opens the app in an editor tab at full width and closes the sidebar.
- The button to import a bank statement moved to the title bar of the tab.

## 0.11.1

- Fix: the AI chat with the portfolio no longer fails because of the Claude safeguards. The prompt does not ask the model to write its reasoning.
