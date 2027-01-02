# Changelog

## 0.6.1

- `npm run package` runs all the checks first and verifies the content of the VSIX. `npm run release` also publishes it.
- **Commit** includes `My_Portfolio.csv` of the data repository. The list of changed files shows it.

## 0.6.0

- The Activity Bar icon opens the app in an editor tab at full width and closes the sidebar.
- The button **Add Transaction** moved to the title bar of the tab.

## 0.5.0

- The extension writes `Portfolio/local/summary.json` for the AI assistant of Budget App. Git ignores this file.

## 0.4.3

- An ETF that a broker calls `Stock` (Flatex) is in the category ETF. The type comes from Yahoo.
- A broker symbol such as `FWRA.MI` stays. The app no longer replaces it with another exchange of the same ISIN.
- `BRK.B` gets its price from Yahoo.
- `SP5A.MI` of the CSV and `IE000XZSV718` are one instrument (default of `instrumentAliases`).

## 0.4.2

- An import preview uses `transfer-costs.csv`. A new full export needs no change of the file.
- A transfer without a cost says which file to complete.

## 0.4.1

- Flatex: a re-booking (`Thesaurierung`) no longer sets the cost to zero.
- Flatex: a reverse split with a new ISIN keeps the cost.
- Flatex: `Portfolio/flatex/transfer-costs.csv` (`ISIN;Shares;Invested (EUR)`) gives the cost of securities moved in from another bank.

## 0.4.0

- Automatic refresh with a GitHub Action in the private data repository: prices and broker positions at fixed times, with the PC off. Template: `cloud/portfolio-refresh.yml`.
- The Action writes `auto.json` to the separate branch `portfolio-auto`. It never writes to `main`.
- `Portfolio/web/state.json` now has `depositCosts`. Press **Pubblica per il web** again after the update.
- The web app and the Broker page show the time of the last automatic refresh and its problems.

## 0.3.0

- Web app on GitHub Pages: the same dashboard on a phone or a desktop. It reads the private data repository with a GitHub token and can save transactions and broker CSV imports.
- New button **Pubblica per il web** on the Broker page: publishes prices, settings and broker snapshots, then commits and pushes.
- New file `Portfolio/web/state.json` in the data repository (no keys).

## 0.2.11

- New setting `portfolioReader.excludedInstruments` (default `BCI5`, `LAPTOP-EUR`): these broker positions do not count in the portfolio.

## 0.2.10

- Trade Republic: the invested capital of a crypto is exactly the cost file minus Bitpanda, when the quantities agree.

## 0.2.9

- Trade Republic: the transfer cost of SOL and BTC takes Bitpanda at the dates of the cost file, so later Bitpanda buys and rewards do not change it. Synchronise Bitpanda once after the update.

## 0.2.8

- Trade Republic: for a crypto that Bitpanda holds too, the transfer cost is the cost file minus Bitpanda.

## 0.2.7

- Trade Republic: the cost of a transferred crypto comes from `Crypto_Portfolio_csv.csv` of the data repository, not from the file price.

## 0.2.6

- Trade Republic: a free crypto receipt of 20 EUR or more is a transfer and counts with its cost (quantity by file price). Smaller ones stay staking rewards at zero cost.

## 0.2.5

- Trade Republic: a custody migration (out and in of the same quantity) and the Stockperk cash credit are no longer reported as unhandled rows.

## 0.2.4

- The CSV import finds the data repository also from the folder of the portfolio CSV.
- The Broker page says that all the shares of a broker count, also when the CSV has fewer.

## 0.2.3

- Almost equal quantities are now equal (0.000011 units, and not more than 1% of a small quantity). The broker quantity wins. The Broker page shows no small fractions.
- New button **Aggiorna il CSV** on the Broker page. It writes the shares and costs of the brokers into the portfolio CSV, so that the CSV view stays a current fallback.
- The write needs a preview and a confirmation. A copy of the old file goes to `backup_<date>_<time>/` beside the CSV.
- New CSV columns hold the shares and the cost of IBKR, Bitpanda and eToro. The `Others` columns still include them.

## 0.2.2

- CSV shares without a broker go to the brokers that hold the same instrument. No selection is necessary.
- The Broker page shows the broker, the quantity and the remainder that counts from the CSV.
- The manual split is now optional (**Correggi a mano**). Saved manual quantities stay active. **Torna automatico** removes them.
- The match also knows crypto pairs, `BRK.B` and `BRK-B`, rows with only an ISIN, and one ticker on two exchanges with the same price.

## 0.2.1

- CSV shares can have several brokers, each with a quantity.
- IBKR options are in the live view and in the totals. The dashboard shows them in a separate section, ordered by expiry. A sold option has a negative value.
- Short IBKR stocks are in the totals, with a negative value and a negative cost.
- A warning lists the expired options. They are not in the totals.
- The IBKR guide has a text for the Mexem AI assistant, with the button **Copia testo**.
- After the update, press **Sincronizza** on IBKR one time. A recent snapshot stays for 6 hours and has no options.

## 0.2.0

- Live view (default) for IBKR, Bitpanda, eToro, Trade Republic and Flatex; the CSV view stays as backup.
- API sync for IBKR (Flex Web Service), Bitpanda and eToro; CSV import for Trade Republic and Flatex.
- Imports are filed in `Portfolio/` of the data repository, with update, commit and push buttons.
- New Broker page with export guides; the dashboard shows the value and the data date of each broker.

## 0.1.0

- First release: dashboard, transactions, stock analysis and AI assistant for a CSV portfolio.
