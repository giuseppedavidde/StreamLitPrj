# Portfolio Reader for VS Code

Live portfolio across IBKR (Mexem), Bitpanda, eToro, Trade Republic and Flatex, with the CSV portfolio (`My_Portfolio.csv`, separator `;`) as backup view. Dashboard, transactions, stock analysis and AI assistant. Python is not necessary at run time.

## Features

- **Live view** (default): broker positions, plus the CSV shares that no broker replaces. **CSV (backup)** shows the CSV only.
- **Broker page**: status, date of the data, buttons and export guide for each broker, and the git buttons of the data repository.
- **Dashboard**: portfolio value, invested capital, gain and total return, category shares, treemap, donut charts, gain per symbol and the DCA table.
- **Options** (IBKR): a separate section ordered by expiry, with cost, value and gain in EUR. Sold options and short stocks have a negative value and are in the totals.
- **Operations**: buy, sell or set a position per broker (Trade Republic, Flatex, Others) in EUR or USD. The raw CSV is shown read-only.
- **Stock analysis**: price, moving average, volume and OBV for a symbol and a date range.
- **AI assistant**: questions about the portfolio, with the same providers as Budget App.

## Installation

```bash
npm install
npm run package
code --install-extension ../portfolio-reader-0.2.11.vsix
```

Open the **Portfolio Reader** view in the activity bar. The extension looks for `My_Portfolio.csv` in the workspace folder and in `Portfolio_Reader/`. Use **Apri CSV** to select another file.

## Brokers

| Broker | How | What you need |
|---|---|---|
| IBKR (Mexem) | Flex Web Service, automatic | Token and Query ID of an Activity Flex Query with `Open Positions`, `Summary`, all fields. Options need the `Multiplier` field. The guide has a text for the Mexem AI assistant. Holdings are from the last report date. |
| Bitpanda | Public API, automatic | API key with `balance`, `trading`, `transaction`. No `-write` scope. |
| eToro | Public API, automatic | Public API Key and User Key, environment `Real`, permission `Read`. |
| Trade Republic | CSV import | Official transaction export. |
| Flatex | CSV import | `Depotumsätze`; `Depotbestand` is optional. |

Each broker has the buttons **Apri sito** and **Guida** (the steps in Italian, with the parts that nobody tested in a real account).

A sync runs when the view opens, if the last one is older than 6 hours, and on **Sincronizza** or **Aggiorna**. A failed sync keeps the old data.

- Bitpanda: **Costo depositi** sets the EUR cost of one deposited coin. The command `Portfolio: Show Bitpanda Operation Types` lists the operation types without amounts.
- Imports: **Saldo iniziale** corrects a position with an incomplete history.
- CSV shares without a broker column (`Others` and unassigned) go to the brokers that hold the same instrument. You make no selection.
- The match uses the ISIN, the full Yahoo symbol or the crypto code. Two exchanges of one ticker match only if both prices in EUR differ by 2% or less.
- The matched shares leave the CSV count, with their part of the cost. The remainder counts from the CSV. The Broker page shows both.
- Quantities that differ by 0.000011 units or less are equal, and the broker quantity wins. For a small quantity the limit is 1%. For a large quantity the limit is one millionth.
- **Correggi a mano** is optional. A saved manual quantity has precedence over the automatic match. **Torna automatico** removes it.
- Old broker data stays in the calculation until the next sync.

## Update of the CSV

**Aggiorna il CSV** on the Broker page writes the live portfolio into the CSV. It never runs automatically.

1. The preview shows each changed row, the rows that stay as they are, and the reason.
2. **Scrivi nel CSV** asks for a confirmation.
3. The extension copies the old file to `backup_<date>_<time>/` beside the CSV. Then it writes the CSV.

- A broker with data gives the quantity and the cost. The CSV shares that no broker holds stay in `Others`.
- `IBKR Shares`, `IBKR Invested (USD)` and `IBKR Invested (EUR)` are a part of the `Others` columns. Bitpanda and eToro have the same columns. If a broker has no data later, its CSV shares count again.
- `Others Investment` is a plain sum if a row has costs in USD and in EUR. The columns with a currency are exact.
- A sold position stays as a row with 0 shares. An uncertain sale does not change the row.
- A position with an unknown cost, an unknown ticker or a possible duplicate stays out, with a reason in the preview.
- Options and short positions are only in the live view.
- Old broker data is used as in the live view. The preview shows a warning.
- The extension does not commit or push the CSV. **Commit** includes the CSV and its backup only if the CSV is in `Portfolio/` of the data repository.

## Data repository

The import store is the folder `Portfolio/` of a local clone of `Data_for_Analysis`. The extension finds a sibling clone of the workspace (or of a parent folder or of the portfolio CSV), or uses `portfolioReader.dataRepoPath`.

```bash
git clone https://github.com/giuseppedavidde/Data_for_Analysis.git
```

```
Portfolio/README.md
Portfolio/trade-republic/transactions/<from>_<to>_<sha8>.csv
Portfolio/flatex/transactions/<from>_<to>_<sha8>.csv
Portfolio/flatex/holdings/<date>_<sha8>.csv
Portfolio/ibkr/snapshot.json
Portfolio/bitpanda/snapshot.json
Portfolio/etoro/snapshot.json
```

- **Importa CSV** shows a preview. Nothing is written before **Conferma**. The original download does not change.
- New exports in the downloads folder (last 30 days) appear on the Broker page.
- At start the extension fetches and fast-forwards only. **Commit** saves only `Portfolio/`. **Push** sends all local commits of the branch. There is no force, reset, stash or rebase.
- `snapshot.json` changes only if instruments, shares or cost change.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `portfolioReader.csvPath` | empty | Absolute path of the CSV. |
| `portfolioReader.excludedInstruments` | `BCI5`, `LAPTOP-EUR` | Broker instruments that do not count. |
| `portfolioReader.dataRepoPath` | empty | Clone of `Data_for_Analysis`. |
| `portfolioReader.downloadsPath` | empty | Downloads folder. Empty means `~/Downloads`, else `~/Scaricati`. |
| `portfolioReader.instrumentAliases` | `{}` | CSV symbol to ISIN, to merge rows. |
| `portfolioReader.brokerUrls` | `{}` | Other URL for a broker button, by broker ID (`https` only). |
| `portfolioReader.defaultProvider` | `opencode` | AI provider. |
| `portfolioReader.defaultModel` | `deepseek-v4-pro` | AI model. |
| `portfolioReader.claudeCode.path` | `claude` | Claude Code CLI. |

API keys go to VS Code SecretStorage. A `.env` file in the workspace is the fallback.

## Data source

Prices, exchange rates and history come from the Yahoo Finance endpoints that `yfinance` uses. No API key is necessary. These endpoints are not an official API: Yahoo may change them or limit requests. A symbol without data is shown as `n/d` and is left out of the totals. It is never counted as zero. Quotes are cached for 15 minutes.

## Privacy

- The CSV portfolio stays on your machine. A sync or an import never writes it. Only a transaction or **Aggiorna il CSV** does.
- Broker keys are in VS Code SecretStorage. The webview never receives them. Broker requests are `GET` only, to `ndcdyn.interactivebrokers.com`, `api.public.bitpanda.com` and `public-api.etoro.com`.
- Stored imports have no IBAN, card payments or account numbers. They do have your transactions and holdings: keep the data repository private.
- Yahoo Finance receives the symbols, option contract symbols, ISIN codes, currencies and date ranges that you request. It does not receive quantities or amounts.
- A chat question, the portfolio table and the options table go to the AI provider that you select.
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
- There is no value history of the portfolio.
- No broker path was tested with real data. Compare positions, quantities and total cost with each broker app.
- Cash, futures, futures options and CFDs are skipped rows. eToro short positions are also skipped rows.
- Only IBKR options are supported.
- Costs in foreign currency use the exchange rate of today.
- An expired option leaves the totals until the next Flex report.
- Flatex `Depotumsätze` has no fees. The column names of the cost in `Depotbestand` are an assumption.
- Trade Republic splits and other rare row types need a manual check.
- Trade Republic marks transfers and staking rewards of crypto in the same way (`FREE_RECEIPT`). From 20 EUR it is a transfer, with the file price as cost. Below, it is a reward at zero cost. The cost of a transfer comes from `Share Cost (EUR)` in `Crypto_Portfolio_csv.csv` of the data repository, if the crypto is there. If Bitpanda holds it too, the cost is (file total − Bitpanda) / (file quantity − Bitpanda quantity), with Bitpanda taken at the dates of the file (`Last Update` columns) from its history. Without a history, or after a later Bitpanda sale, the file average stays. If the remaining quantity agrees with the Trade Republic export (1%), the invested capital is exactly that remainder plus the later buys.
- If an instrument has a different ticker in the CSV and no match, the shares can count two times. The Broker page shows them as a remainder. Add the ISIN in `portfolioReader.instrumentAliases`.
- The automatic match assumes that equal instruments are the same shares. If you also hold them at a broker without data, use **Correggi a mano**.
- The Streamlit app keeps the broker columns inside `Others`, but does not update them. A sale from `Others` first reduces the shares without a broker.
