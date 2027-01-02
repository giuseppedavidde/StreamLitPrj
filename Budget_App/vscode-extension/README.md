# 💰 Budget App Manager (VS Code extension)

A VS Code extension that reproduces the features of the Streamlit **Budget App**:
SQLite personal-budget database, Plotly dashboard, monthly editor, AI bank-statement
import and an AI financial assistant.

Everything runs locally inside the extension host. The webview loads **no CDN assets**:
Plotly is bundled in `dist/media/plotly.min.js`.

## Features

The Activity Bar icon opens the app in an editor tab and closes the sidebar. The sidebar that
this README names below is the navigation column inside the tab.

### Dashboard
- Animated top band: total wealth (investments included), liquidity and investments,
  savings-rate ring, changes against the previous month, one year ago and the record,
  and growth over the trend horizon. The wealth is the sum of the monthly flows. It is
  not a bank balance and it has no market returns.
- **Cosa è cambiato**: up to five sentences about the selected month (unusual categories,
  records, positive streaks, spend against the same month last year). No AI, no network.
- Money-flow (Sankey) chart for the selected month or the trend horizon; waterfall in a second tab.
- Light and dark themes that follow VS Code.
- **Run-rate & KPI** for the last 12 months (mean, median, sparklines).
- **Statistiche Patrimonio**: distributions, savings stats, CAGR, YoY growth, runway.
- Charts: patrimonio history + 12-month forecast with 80% CI band, investments,
  cash flow, expense donut, savings rate, net savings + 6-month
  moving average, year × month heatmap, stacked category trend, 3-year YoY comparison,
  benchmark vs budget targets and delta.
- Filters in the sidebar (and on the page): selected month, trend horizon
  `3 / 6 / 12 / 24 / All`, optional exclusion of `Investimenti` and
  `Spese Straordinarie`, optional inclusion of `Acquisto Auto` (CAPEX view).
- Tabs **Mese Selezionato** / **Periodo (N mesi)** for the expense detail.

### Gestione Dati
- Editable monthly-budget table (add, edit, delete rows, save).
- Budget-targets editor per expense category (prefilled with the historical mean).
- Merchant → category mapping table: view, manual override, add, delete, seed import,
  JSON export. Manual entries have absolute priority over LLM/seed entries.
- SQLite info panel and CSV export.

### Gestione Mese
- Drag & drop **PDF or CSV** bank statement.
- PDF text extraction with **pdfjs-dist** (pure Node/TypeScript, no Python).
- AI categorization in two modes, exactly like the Streamlit app:
  - `hybrid (merchant map + AI)` — deterministic shortcuts, merchant map, then LLM for the rest.
  - `llm_only (force LLM on all)` — bypasses every deterministic shortcut.
- Review table with category dropdowns, row deletion, AI statistics, monthly totals
  preview and markdown report.
- The review is cumulative: a new file adds rows to the pending review until you
  save. Nothing is lost when you process a second statement.
- `Conferma e Salva` uses an in-webview two-click confirmation, because webview
  native dialogs are not reliable.
- Saves the month incrementally (existing months are summed) and persists individual
  transactions. Manual corrections are learned as `source='manual'`.
- After a save the imported month becomes the selected month in the sidebar.
- Manual month entry form (create or increment). It defaults to the newest month in
  the database, detects an existing month by name or number, and shows the current
  values before you add new ones.

### 💬 Assistant AI
- Streaming responses rendered as markdown.
- Chat history in the webview.
- The same data-context system prompt used by the Streamlit app (CSV of all months,
  “Thinking:” instructions, Italian answer).
- Works with OpenCode Go, Gemini, Groq, Ollama, OpenRouter, Puter, LlamaCpp and Claude Code (Claude subscription).
- Investment portfolio (with Portfolio Reader 0.5.0 or later):
  - Data: totals, categories, brokers, the largest positions, open options and missing data. No keys and no account numbers.
  - Source: `Portfolio/local/summary.json` in the local clone of `Data_for_Analysis`. The extension finds the clone like Portfolio Reader does (`portfolioReader.dataRepoPath`, else a sibling of the workspace or of the portfolio CSV).
  - Refresh: before a chat message, if the file is missing or older than 6 hours, the extension asks Portfolio Reader to write it again. It waits up to 20 seconds and tries at most every 10 minutes.
  - Control: the checkbox `Includi il portafoglio investimenti` in the chat page.
  - Data older than 7 days: the page and the AI give a warning. Missing or unreadable data: the chat works without it, and the AI is told that the data is not available.

### Cloud sync (optional)
- GitHub Contents API backup/restore through `GITHUB_TOKEN`.
- Uploads `budget.db` and the CSV export to the configured repo/branch/path.
- `Scarica CSV` downloads the remote CSV and seeds an empty local database.
  Read access works without a token for public repositories (raw URL). A private
  repository needs the GitHub token also for read access. If the anonymous read
  returns `404` or `401`, the message tells you to save a token.
- `Restore` falls back to the CSV seed when the remote DB file is missing.
- Empty database imports the remote CSV automatically on first open. The import
  never overwrites a database that already contains rows.
- Default paths: repo `giuseppedavidde/Data_for_Analysis` (private, holds the budget data),
  DB `Budget_App/budget.db`, CSV `Budget_App/budget_database.csv`.
  The public repository `giuseppedavidde/StreamLitPrj` holds only code and the web page.
- Backup now, restore, status. Tokens are never logged.

## Web app (GitHub Pages)

The same source builds a static web app. URL: `https://giuseppedavidde.github.io/StreamLitPrj/Budget_App/`.

Features: Dashboard, Gestione Dati, Gestione Mese and the AI import. The AI assistant chat is not in the web app.

### First use on a phone or a PC

1. Open the URL.
2. If the local database is empty and a cloud repository is set, the app downloads the CSV (`Budget_App/budget_database.csv`) from the repository. The default repository `giuseppedavidde/Data_for_Analysis` is private, so this step needs the GitHub token (step 3).
3. Open `⚙️ Filtri e impostazioni` (phone) or the sidebar (PC). In `☁️ Cloud Sync`, save a GitHub token.
4. Use `⬇️ Restore` to load `budget.db`. Use `⬆️ Backup ora` after changes. With this step, the phone and the PC share the same data.

### GitHub token

Use a fine-grained personal access token. Give it access to the repository `giuseppedavidde/Data_for_Analysis` only, with the permission `Contents: Read and write`. The page stores the token only in `localStorage` of this browser. Any person with access to this browser profile can read the token.

### AI

`🆓 Puter.js` is the default provider. It needs no API key. Click `🔑 Accedi a Puter` one time. A Puter popup opens. Allow popups for the page. Puter uses the "User-Pays" model: the AI usage counts against the Puter account of the user. Gemini, Groq and OpenRouter are optional. Their API keys stay only in this browser.

### Privacy

The transactions of a bank statement go to the selected AI provider (Puter and its model, or Gemini, Groq, OpenRouter). The site files contain no budget data. The database stays in IndexedDB of the browser. The cloud backup goes to the configured GitHub repository. Keep that repository private. If it is public, the backup is public too.

### Storage limits

The browser can remove IndexedDB data. Safari on iOS can remove the data of a site after 7 days without a visit. A page on the home screen keeps its data. Make a cloud backup after each import.

### Install

Use "Add to Home Screen" (iOS Safari) or "Install app" (Chrome). The app has no offline mode.

### Local build

Run `npm run build:web`, then `npm run serve:web`, then open `http://localhost:8080/`.

### Repository setting (manual, one time)

In GitHub, open Settings → Pages and set Source = `GitHub Actions`. After that, each push to `main` that changes `Budget_App/vscode-extension/**` publishes the site. You can also start the workflow `Web apps (GitHub Pages)` manually. This workflow publishes both apps: Budget App and Portfolio Reader. The workflow never publishes `.db` or `.csv` files: `npm run build:web` fails when `dist-web` contains one.

## AI providers

| Provider | Transport | Models |
|---|---|---|
| `opencode` | `opencode` CLI (`opencode run --format json --model opencode-go/...`) | live catalog from `https://opencode.ai/zen/go/v1/models`, merged with a static fallback |
| `gemini` | Google Generative Language REST | `gemini-2.5-flash`, `gemini-2.5-pro`, … |
| `groq` | OpenAI-compatible | `moonshotai/kimi-k2-instruct`, … |
| `ollama` | OpenAI-compatible (`http://localhost:11434/v1`) | any local model |
| `openrouter` | OpenAI-compatible | any OpenRouter model |
| `puter` | OpenAI-compatible | Claude/Gemini free tier |
| `llamacpp` | OpenAI-compatible (`http://localhost:8080/v1`) | any loaded llama-server model |
| `puterjs` | Puter.js in the browser (web app only), no API key | `gemini-3.5-flash-lite` (default), `gpt-6-luna`, … (live list from `puter.ai.listModels()`) |
| `claudecode` | local Claude Code CLI (`claude -p --output-format stream-json`), Claude subscription, no API key | `sonnet` (default), `opus`, `haiku`, `fable` |

The `puter` row is the OpenAI-compatible endpoint with an API key, for the extension only.
The `puterjs` row is Puter.js, for the web app only.

When `opencode` is selected the extension creates an OpenCode agent with the model
prefixed as `opencode-go/<model>` and a **300 s** timeout. The model list is fetched
live and cached for 5 minutes; the `Aggiorna` link in the sidebar forces a new fetch. The agent is recreated
automatically when the provider, model or API key changes.

When `claudecode` is selected the extension runs the installed Claude Code CLI in headless mode.
The provider uses the Claude subscription (Pro or Max) of the user. The provider never uses an API key and never causes pay-per-token charges.

Requirements: install Claude Code, then run `claude auth login` with the claude.ai account. The command `claude auth status` must show `"authMethod": "claude.ai"`.

The extension deletes all `ANTHROPIC_*` variables, all `CLAUDE_CODE_USE_*` variables and similar variables from the CLI environment.
The extension stops the request if the CLI reports an API key source.
The provider `anthropic` (API key) is no longer available. A user who selected `anthropic` gets the default provider.

The CLI runs in a temp directory with no tools, no session persistence, no hooks, no MCP servers, no `CLAUDE.md` and no user settings.
The flags are `--tools ""`, `--no-session-persistence`, `--safe-mode`, `--restricted`, `--strict-mcp-config` and `--disable-slash-commands`.
The prompt goes through stdin. The system text goes through a temp file (`--system-prompt-file`).

The default model is `sonnet`, because the Pro plan has low usage limits and `opus` uses the limit faster.
Each import and each chat message uses part of the subscription limit.
When the CLI reports the limit, the extension shows a clear error.
The setting `budgetApp.claudeCode.path` sets the CLI path.

## Security

- API keys and the GitHub token live in **VS Code SecretStorage**.
- `.env` is supported only as a fallback (workspace root or extension folder).
- Nothing is written into `settings.json` except non-secret configuration.
- `.env`, `budget.db` and real data are git-ignored. Use `.env.example` as a template.
- The webview has a nonce-based CSP and no network access (`connect-src 'none'`).
- With `budgetApp.portfolio.enabled`, the portfolio summary goes to the selected AI provider with each chat message. The web app does not use it.

## Installation (development)

```bash
npm install
npm run build
```

Then press `F5` in VS Code (Extension Development Host) or install the packaged VSIX.

## Commands

- **Budget: Open Dashboard** (`budget.openDashboard`)
- **Budget: Import Bank Statement** (`budget.importBankStatement`)

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `budgetApp.dbPath` | `""` | SQLite path; empty = `<globalStorage>/budget.db` |
| `budgetApp.defaultTimeWindow` | `"12"` | `3`, `6`, `12`, `24`, `All` |
| `budgetApp.defaultProvider` | `"opencode"` | default AI provider (`opencode`, `gemini`, `groq`, `ollama`, `openrouter`, `puter`, `llamacpp`, `claudecode`) |
| `budgetApp.defaultModel` | `"deepseek-v4-pro"` | default model |
| `budgetApp.claudeCode.path` | `"claude"` | path of the Claude Code CLI used by `claudecode` |
| `budgetApp.portfolio.enabled` | `true` | send the Portfolio Reader summary to the AI provider with each chat message |
| `budgetApp.cloud.enabled` | `true` | enable GitHub sync |
| `budgetApp.cloud.repo` | `"giuseppedavidde/Data_for_Analysis"` | `owner/repo` (private repository: a GitHub token is required) |
| `budgetApp.cloud.branch` | `"main"` | branch |
| `budgetApp.cloud.path` | `"Budget_App/budget.db"` | DB path in the repo |
| `budgetApp.cloud.csvPath` | `"Budget_App/budget_database.csv"` | CSV path in the repo |

## Database

The schema mirrors the Streamlit `db.py`:

- `monthly_budget` — all base columns and `UNIQUE(Year, MonthNum)`.
- `transactions` — daily transactions with `month_ref`.
- `budget_targets` — category targets.
- `merchant_categories` — normalized merchant → category, with `source`, `confidence`,
  `times_seen`, `first_seen`, `last_seen`.

On startup the extension creates the database, seeds `media/merchant_seed.json` once
(only when the mapping is empty) and migrates `budget_database.csv` when it finds one
next to the DB path or in the workspace root. Every write creates a `.bak` backup first.

The extension uses **sql.js** (SQLite compiled to WebAssembly), so there is no native
build step and `vsce package` works on any platform.

## Development

```bash
npm run typecheck   # tsc --noEmit (strict)
npm test            # vitest (metrics, forecast, merchant normalization, classification modes, DB, PDF, cloud)
npm run build       # esbuild: extension + webview + local Plotly/sql.js/pdf.js assets
npx @vscode/vsce ls # inspect the package contents
npm run preview     # writes dist-preview/index.html with synthetic data; open with ?theme=dark or ?theme=light
node scripts/webview-smoke.mjs  # jsdom smoke test of the webview (needs npm run build)
npm run smoke:host             # mock VS Code host: activation, DB seed, save, targets, merchant map
npm run package                # all checks, then a verified VSIX of the committed files
npm run release                # the same on a clean main, then push and GitHub release (-- --dry-run: no push, no VSIX)
```

The backend smoke test bundles and runs the SQLite + PDF code paths against the
packaged assets:

```bash
npx esbuild scripts/smoke.ts --bundle --platform=node --format=cjs --target=node18 \
  --external:canvas --outfile=/tmp/budget-smoke.cjs
node /tmp/budget-smoke.cjs
```

Sample data with synthetic values: `media/examples/sample_budget_database.csv`.
Copy it to `budget_database.csv` in the workspace root to exercise the CSV migration.

## Known limitations vs the Streamlit app

- Chat attachments (images/PDF) are not forwarded to the model.
- AI classification batches run sequentially; there is no cancellation button mid-batch.
- Bank PDFs are read as text with pdfjs-dist. Scanned/image-only PDFs are rejected with a clear error.
- LlamaCpp uses an already-running OpenAI-compatible `llama-server`; the extension does not start or stop it.
- The dashboard recomputes in the webview from the pure `metrics`/`forecast` modules.
  No `statsmodels` equivalent is needed because the app uses a deterministic linear
  trend + calendar-month seasonality forecast.
- Dynamic provider model discovery is best effort (static lists are always available).

## License

MIT — see `LICENSE`.
