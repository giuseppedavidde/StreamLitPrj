# Crypto Tracker

Estensione VS Code per il portafoglio crypto: le funzioni di `Crypto_Tracker.py` in una vista laterale e in una dashboard.

- Righello del costo: dove si trova ogni prezzo rispetto al costo medio.
- Prossimo acquisto: ripartizione del budget con i moltiplicatori Smart DCA.
- Andamento delle quantità di oggi ai prezzi di allora.
- Transazioni, importazione Bitpanda, sincronizzazione con GitHub.
- Report AI con domande di approfondimento.

## Token GitHub

Serve un token in `GITHUB_TOKEN`. Con un token fine-grained scegli il repository dei dati e il permesso `Contents: read and write`.

L'estensione cerca il file `.env` in quest'ordine:

1. il file indicato in `cryptoTracker.envPath` (comando «Seleziona il file .env»);
2. `<workspace>/Crypto_Tracker/.env`;
3. `<workspace>/.env`;
4. `<workspace>/StreamLitPrj/Crypto_Tracker/.env`.

Dopo i file legge le variabili d'ambiente. Il token non viene salvato nella cache e non compare nei log.

Repository e percorso del CSV: `cryptoTracker.github.repository` e `cryptoTracker.github.path`.

## Invio e conflitti

Le modifiche restano locali finché non scegli «Invia a GitHub» e confermi le righe mostrate. L'invio usa la versione dell'ultimo scaricamento.

- Se il file su GitHub è cambiato, l'invio si ferma e le modifiche restano. Scarica di nuovo: le transazioni vengono riapplicate al nuovo file, le importazioni vanno rifatte.
- Se la risposta si perde e non è possibile rileggere il file, al prossimo scaricamento l'estensione chiede se tenere o scartare le modifiche. Se le tieni e l'invio era riuscito, le transazioni contano due volte.

Senza un token valido puoi usare «Apri un CSV locale». L'invio resta disattivato finché uno scaricamento non riesce.

## Importazione Bitpanda

Le regole sono quelle dell'app Python:

- esclusi `stake`, `transfer`, ETH, EUR e BNB; per SOL contano solo gli acquisti;
- per XRP contano le transazioni da un identificativo fisso in poi;
- depositi BTC e DOGE usano un prezzo fisso;
- le vendite rendono negativa la quantità ma il loro importo in EUR resta positivo.

Per questo vendite e prelievi possono dare totali sbagliati: controlla l'anteprima. Gli asset con meno quantità rispetto al file attuale non sono preselezionati (possono mancare le ricompense di staking). Gli asset assenti dal file restano invariati.

## Report AI

Il report invia al provider scelto le quantità, i costi, le metriche tecniche degli asset selezionati, il budget e i documenti di conoscenza (cartella `crypto_trading` e skill locali). Chiama anche CoinGecko per i volumi (`COINGECKO_API_KEY` facoltativa). La ripartizione calcolata dalla dashboard non entra nel prompt.

Provider: OpenCode, Gemini, Groq, Ollama, OpenRouter, Puter, llama.cpp, Claude Code. Le chiavi salvate dalla dashboard vanno in SecretStorage.

## Dati di mercato

Prezzi dal ticker pubblico Bitpanda, storico giornaliero da Yahoo Finance (`<simbolo>-EUR`). Per simboli nuovi Yahoo può restituire una moneta diversa.

## Sviluppo

```bash
npm install
npm run golden      # richiede ../.venv
npm run typecheck && npm test
npm run smoke:webview && npm run smoke:host
npm run preview     # dist-preview/index.html?theme=dark&surface=panel
npm run package     # ../crypto-tracker-0.1.0.vsix
```
