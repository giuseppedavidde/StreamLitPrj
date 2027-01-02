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
code --install-extension ../portfolio-reader-<version>-<commit>.vsix
```

Click the **Portfolio Reader** icon in the activity bar: the app opens in an editor tab at full width. The extension looks for `My_Portfolio.csv` in the workspace folder and in `Portfolio_Reader/`. Use **Apri CSV** to select another file.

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
- The extension does not commit or push by itself. **Commit** includes the CSV if it is `My_Portfolio.csv` in the root of the data repository, or a file in `Portfolio/`. **Pubblica per il web** also commits and pushes it.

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
Portfolio/web/state.json
Portfolio/local/summary.json
```

- `local/summary.json` is a short summary (totals, categories, brokers, largest positions, options, missing data) for the AI assistant of Budget App. The extension writes it after each complete evaluation, and when Budget App asks for it. `Portfolio/local/` has a `.gitignore` with `*`: the file stays on this PC.
- **Importa CSV** shows a preview. Nothing is written before **Conferma**. The original download does not change.
- New exports in the downloads folder (last 30 days) appear on the Broker page.
- At start the extension fetches and fast-forwards only. **Commit** saves only `Portfolio/` and `My_Portfolio.csv`. **Push** sends all local commits of the branch. There is no force, reset, stash or rebase.
- `snapshot.json` changes only if instruments, shares or cost change. **Pubblica per il web** also writes newer prices and dates.
- **Pubblica per il web** is the exception to the manual **Commit** and **Push**: it commits and pushes itself.

## Web app (GitHub Pages)

URL: <https://giuseppedavidde.github.io/StreamLitPrj/Portfolio_Reader/>

The same dashboard, Broker page and Operations page run in a browser, on a phone or on a desktop. The app reads the branch `main` of the private repository `Data_for_Analysis`.

### First use

1. In VS Code, synchronise the brokers and press **Pubblica per il web** on the Broker page.
2. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new): only the repository `Data_for_Analysis`, with an expiration date.
3. Open the URL, paste the token and press **Collega**. Do this on each device.
4. Optional: use "Add to Home Screen" (iOS Safari) or "Install app" (Chrome). The app has no offline mode.

Set `portfolioReader.csvPath` to `My_Portfolio.csv` of the data repository, so that VS Code and the web app use one CSV.

### Token

- `Contents: Read-only` is sufficient to view. `Contents: Read and write` is necessary to save.
- The token stays in the `localStorage` of the browser. **Rimuovi token** deletes it from this browser. To revoke it, delete the token in the GitHub settings.
- Both web apps have the origin `https://giuseppedavidde.github.io`. Code of the Budget App page, which includes the external Puter.js script, can read the token. An expiration date and access to one repository limit the damage.

### What it can do

- Read: dashboard, options, broker page.
- Write: transactions in `My_Portfolio.csv`, and new Trade Republic or Flatex export files. Each write is a commit. GitHub rejects the write if the file changed in the meantime. The app never repeats a write automatically.
- Not available: AI assistant, stock analysis, broker sync and keys, manual share assignment, opening balances, deposit costs and **Aggiorna il CSV**.

### Prices

- Stocks, ETFs, options and exchange rates come from the last **Pubblica per il web** or from the [automatic refresh](#aggiornamento-automatico-github-action), whichever is newer. The dashboard shows the date.
- Crypto prices come from the public Bitpanda ticker at each load.
- A browser cannot call Yahoo Finance or the broker APIs, because these services do not permit cross-origin requests (CORS).

### Local preview

```bash
npm run preview:web   # synthetic data, http://localhost:8080/
```

## Aggiornamento automatico (GitHub Action)

Una GitHub Action nel repository privato `Data_for_Analysis` aggiorna prezzi e posizioni dei broker a orari fissi, anche con il PC spento. La web app usa i dati più recenti. Posizioni di Trade Republic e Flatex arrivano solo dagli import CSV: la Action aggiorna soltanto i loro prezzi.

### Installazione

1. Installa la versione 0.4.0 o successiva e premi **Pubblica per il web**.
2. In `Data_for_Analysis` apri `Settings > Secrets and variables > Actions > New repository secret`. Aggiungi solo i secret dei broker che usi.

   | Secret | Permesso minimo |
   |---|---|
   | `IBKR_FLEX_TOKEN` | Token del Flex Web Service: solo report. Usa il token che il PC usa già. Lascia vuota la restrizione IP. |
   | `IBKR_FLEX_QUERY_ID` | Numero della Activity Flex Query. |
   | `BITPANDA_API_KEY` | `balance`, `trading`, `transaction`. Nessun permesso `-write`. |
   | `ETORO_API_KEY`, `ETORO_USER_KEY` | Ambiente `Real`, permesso `Read`. Nessuna whitelist IP. |

3. Installa il workflow con questi comandi. Sostituisci i due percorsi.

   ```bash
   cd /percorso/di/StreamLitPrj
   DATI=/percorso/di/Data_for_Analysis
   git fetch origin
   SHA=$(git rev-parse origin/main)
   git -C "$DATI" pull --ff-only
   mkdir -p "$DATI/.github/workflows"
   git show "$SHA:Portfolio_Reader/vscode-extension/cloud/portfolio-refresh.yml" \
     | sed "s/__TOOL_SHA__/$SHA/" > "$DATI/.github/workflows/portfolio-refresh.yml"
   grep 'ref: ' "$DATI/.github/workflows/portfolio-refresh.yml"
   git -C "$DATI" add .github/workflows/portfolio-refresh.yml
   git -C "$DATI" commit -m 'Aggiunge aggiornamento automatico' -- .github/workflows/portfolio-refresh.yml
   git -C "$DATI" push
   ```

4. Prima del commit controlla che `grep` mostri uno SHA di 40 caratteri. Se GitHub rifiuta il push perché manca lo scope `workflow`, esegui `gh auth refresh -s workflow`.
5. Apri `Actions > Portfolio refresh > Run workflow`. Poi premi **Aggiorna** nella web app.

### Uso

- **Chiavi separate**: crea per la Action una API key Bitpanda e una chiave eToro diverse da quelle del PC, così le puoi revocare separatamente.
- **Aggiornare il programma**: ripeti i comandi del passo 3. Il commit fissato non cambia mai da solo.
- **Fermare**: disabilita il workflow nella pagina Actions. Per togliere un broker, rimuovi anche i suoi secret.
- **Sicurezza**: il token della web app non deve avere il permesso `Workflows`. Non scrivere mai una chiave in un file o in una chat.

### Orari e costi

- Da lunedì a venerdì alle 09:52, 13:52, 17:52 e 22:52; sabato e domenica alle 09:52. Fuso `Europe/Rome`.
- Sono circa 95 esecuzioni al mese. Con 1-2 minuti fatturati ciascuna sono circa 95-190 minuti: è una stima. GitHub Free include circa 2.000 minuti Linux al mese per i repository privati, per tutti i workflow insieme.
- Il risultato sta nel branch `portfolio-auto`: un solo file (`auto.json`) in un solo commit, sostituito a ogni esecuzione con un push forzato. `main` non riceve commit.

### Limiti

- Secondo segnalazioni in alcuni forum, Yahoo blocca con HTTP 429 gli indirizzi cloud condivisi. Non è verificato per i runner di GitHub. In quel caso restano i prezzi precedenti, con la loro data.
- Non è verificato che IBKR, Bitpanda ed eToro accettino richieste dai runner di GitHub: lo mostra la prima esecuzione manuale.
- IBKR permette 1 richiesta al secondo e 10 al minuto per token: una sincronizzazione sul PC nello stesso momento può dare errore. Le posizioni Flex sono quelle dell'ultimo report.
- Non è verificato se un nuovo token Flex annulli il precedente: usa il token attuale.
- GitHub può ritardare un'esecuzione programmata; secondo segnalazioni può anche saltarla.
- Una chiave scaduta dà un errore sulla scheda del broker e restano i dati vecchi.
- Un'esecuzione con un errore parziale risulta riuscita: il problema si vede nella web app. Fallisce solo se non arriva nessun dato nuovo.
- Il commit fissato e il lock file fissano il codice. La build però esegue `esbuild` da npm nello stesso job, prima del passo con le chiavi: una versione fissata malevola potrebbe alterare il file costruito.
- `contents: write` permette di scrivere in tutto il repository, perché GitHub non ha un permesso per un solo branch. Solo i passi GitHub ricevono questo token.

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

- The CSV portfolio stays on your machine, unless you use **Pubblica per il web** with the CSV of the data repository. A sync or an import never writes it. Only a transaction or **Aggiorna il CSV** does.
- Broker keys are in VS Code SecretStorage. The webview never receives them. Broker requests are `GET` only, to `ndcdyn.interactivebrokers.com`, `api.public.bitpanda.com` and `public-api.etoro.com`. The exception is the optional [GitHub Action](#aggiornamento-automatico-github-action): you add the keys that it uses to GitHub Secrets yourself.
- Stored imports have no IBAN, card payments or account numbers. They do have your transactions and holdings: keep the data repository private.
- Yahoo Finance receives the symbols, option contract symbols, ISIN codes, currencies and date ranges that you request. It does not receive quantities or amounts.
- A chat question, the portfolio table and the options table go to the AI provider that you select.
- Budget App can send the summary of `Portfolio/local/summary.json` to the AI provider that you select in Budget App. The setting `budgetApp.portfolio.enabled` controls this.
- The webview has no network access.

## Development

```bash
npm run build        # bundle into dist/
npm run watch
npm run typecheck
npm test
npm run smoke:webview
npm run smoke:host
npm run smoke:web    # builds dist-web/ and tests it with a synthetic GitHub
npm run smoke:cloud  # builds dist-cloud/ and tests the job of the GitHub Action
npm run preview      # dist-preview/index.html with synthetic data
npm run package      # all checks, then a verified VSIX of the committed files
npm run release      # the same on a clean main, then push and GitHub release (-- --dry-run: no push, no VSIX)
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
