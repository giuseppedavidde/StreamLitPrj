# Portfolio Reader for VS Code

Dashboard, transactions, stock analysis and AI assistant for a CSV portfolio (`My_Portfolio.csv`, separator `;`). Python is not necessary at run time.

## Features

- **Dashboard**: portfolio value, invested capital, gain and total return, category shares, treemap, donut charts, gain per symbol and the DCA table.
- **Operations**: buy, sell or set a position per broker (Trade Republic, Flatex, Others) in EUR or USD. The raw CSV is shown read-only.
- **Stock analysis**: price, moving average, volume and OBV for a symbol and a date range.
- **AI assistant**: questions about the portfolio, with the same providers as Budget App.

## Installation

```bash
npm install
npm run package
code --install-extension ../portfolio-reader-0.1.0.vsix
```

Open the **Portfolio Reader** view in the activity bar. The extension looks for `My_Portfolio.csv` in the workspace folder and in `Portfolio_Reader/`. Use **Apri CSV** to select another file.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `portfolioReader.csvPath` | empty | Absolute path of the CSV. |
| `portfolioReader.defaultProvider` | `opencode` | AI provider. |
| `portfolioReader.defaultModel` | `deepseek-v4-pro` | AI model. |
| `portfolioReader.claudeCode.path` | `claude` | Claude Code CLI. |

API keys go to VS Code SecretStorage. A `.env` file in the workspace is the fallback.

## Data source

Prices, exchange rates and history come from the Yahoo Finance endpoints that `yfinance` uses. No API key is necessary. These endpoints are not an official API: Yahoo may change them or limit requests. A symbol without data is shown as `n/d` and is left out of the totals. It is never counted as zero. Quotes are cached for 15 minutes.

## Privacy

- The CSV stays on your machine.
- Yahoo Finance receives the symbols, ISIN codes, currencies and date ranges that you request. It does not receive quantities or amounts.
- A chat question and the portfolio table go to the AI provider that you select.
- The webview has no network access.

## Development

```bash
npm run build        # bundle into dist/
npm run watch
npm run typecheck
npm test
npm run smoke:webview
npm run smoke:host
npm run preview      # dist-preview/index.html with synthetic data
npm run package
```

## Limits

- The chat does not accept image or PDF attachments. The Streamlit app does.
- A new ticker always gets the category `Stock`.
- For an ISIN, Yahoo selects the exchange.
- The Streamlit app and the extension can write the same file. The extension reads the file again before each write, but there is no file lock.
- There is no cloud sync and no value history of the portfolio.
