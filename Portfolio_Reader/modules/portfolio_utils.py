"""Calcoli del portafoglio, separati dall'interfaccia Streamlit."""

import os
from itertools import product

import pandas as pd

FOREX_SYMBOL = "USDEUR=X"
CURRENCIES = ("USD", "EUR")
EPS = 1e-6

# Nome del broker -> colonne (investimento, quote, costo medio), senza spazi superflui
BROKER_COLUMNS = {
    "Trade Republic": ("TR Investment", "TR Shares", "TR  Average Cost"),
    "Flatex": ("Flatex Investment", "Flatex Shares", "Flatex Average Cost"),
    "Others": ("Others Investment", "Others Shares", "Others Average Cost"),
}


def to_number(value):
    """Converte in float; celle vuote o non numeriche valgono 0."""
    number = pd.to_numeric(value, errors="coerce")
    return float(number) if pd.notna(number) else 0.0


def find_column(df, name):
    """Trova una colonna ignorando maiuscole e spazi esterni, o la crea vuota."""
    for column in df.columns:
        if column.strip().lower() == name.strip().lower():
            return column
    df[name] = float("nan")
    return name


def _infer_broker_currencies(positions, buckets):
    """Deduce la valuta di ogni broker, che il CSV non registra.

    Restituisce un dizionario broker -> valuta, oppure None se i dati non
    permettono di stabilirlo in modo univoco.
    """
    held = [b for b, (_, shares) in positions.items() if shares > EPS]
    used = [c for c in CURRENCIES if buckets[c][0] > EPS]
    if not held:
        return {}
    if len(used) == 1:
        return {b: used[0] for b in held}

    matches = []
    for combo in product(CURRENCIES, repeat=len(held)):
        totals = dict.fromkeys(CURRENCIES, 0.0)
        for broker, currency in zip(held, combo):
            totals[currency] += positions[broker][0]
        if all(
            abs(totals[c] - buckets[c][0]) <= max(0.01, 0.001 * buckets[c][0])
            for c in CURRENCIES
        ):
            matches.append(dict(zip(held, combo)))
    return matches[0] if len(matches) == 1 else None


def apply_transaction(
    df, symbol, broker, currency, mode, side, shares, price, date, symbol_column="Symbol"
):
    """Applica un'operazione e restituisce un nuovo DataFrame.

    mode="delta": acquisto o vendita (side="Buy"/"Sell"). Una vendita riduce il
    capitale investito del costo medio delle quote vendute, non dell'incasso.
    mode="absolute": imposta quote e prezzo medio del broker; sostituisce anche
    le quote non attribuite a nessun broker.
    """
    df = df.copy()
    matches = df.index[df[symbol_column] == symbol]
    if len(matches):
        idx = matches[0]
    else:
        if mode == "delta" and side == "Sell":
            raise ValueError(f"{symbol} non è nel portafoglio.")
        new_row = {column: float("nan") for column in df.columns}
        new_row.update({symbol_column: symbol, "Category": "Stock"})
        df = pd.concat([df, pd.DataFrame([new_row])], ignore_index=True)
        idx = df.index[-1]

    shares_col = find_column(df, "Shares")
    date_col = find_column(df, "Last Purchase (YY-MM-DD)")
    bucket_cols = {
        c: (find_column(df, f"Invested ({c})"), find_column(df, f"Share cost ({c})"))
        for c in CURRENCIES
    }
    broker_cols = {
        name: tuple(find_column(df, column) for column in columns)
        for name, columns in BROKER_COLUMNS.items()
    }

    def cell(column):
        return to_number(df.at[idx, column])

    total = cell(shares_col)
    # valuta -> [capitale investito, quote]
    buckets = {}
    for c, (invested_col, cost_col) in bucket_cols.items():
        invested, cost = cell(invested_col), cell(cost_col)
        buckets[c] = [invested, invested / cost if cost > 0 else 0.0]
    # broker -> [capitale investito, quote]
    positions = {
        name: [cell(columns[0]), cell(columns[1])]
        for name, columns in broker_cols.items()
    }
    currencies = _infer_broker_currencies(positions, buckets)
    broker_currency = (currencies or {}).get(broker)
    position = positions[broker]

    if mode == "delta" and side == "Buy":
        if broker_currency and broker_currency != currency:
            raise ValueError(
                f"Le quote di {symbol} su {broker} sono registrate in "
                f"{broker_currency}: usa la stessa valuta."
            )
        value = shares * price
        buckets[currency][0] += value
        buckets[currency][1] += shares
        position[0] += value
        position[1] += shares
        total += shares

    elif mode == "delta":
        unassigned = max(0.0, total - sum(s for _, s in positions.values()))
        available = min(total, position[1] + unassigned)
        if shares > available + EPS:
            raise ValueError(
                f"Non puoi vendere {shares:g} quote: su {broker} ne risultano "
                f"{available:g}."
            )
        # Quote del broker, al loro costo medio
        from_broker = min(shares, position[1])
        if from_broker > 0:
            position[0] -= position[0] * from_broker / position[1]
            position[1] -= from_broker
        # Capitale investito: prima la valuta del broker, poi l'altra
        first = broker_currency or currency
        remaining = shares
        for c in (first, *(c for c in CURRENCIES if c != first)):
            invested, held = buckets[c]
            sold = min(remaining, held)
            if sold > 0:
                buckets[c] = [invested - invested * sold / held, held - sold]
                remaining -= sold
        total -= shares
        if total <= EPS:
            total = 0.0
            buckets = {c: [0.0, 0.0] for c in CURRENCIES}

    else:
        if currencies is None:
            raise ValueError(
                f"Non riesco a stabilire in quale valuta sono le quote di {symbol} "
                "per ogni broker: usa la modalità Delta."
            )
        positions[broker] = [shares * price, shares]
        currencies[broker] = currency
        buckets = {c: [0.0, 0.0] for c in CURRENCIES}
        for name, c in currencies.items():
            buckets[c][0] += positions[name][0]
            buckets[c][1] += positions[name][1]
        total = sum(s for _, s in positions.values())

    def write(column, value):
        if not pd.api.types.is_float_dtype(df[column]):
            df[column] = pd.to_numeric(df[column], errors="coerce").astype(float)
        df.at[idx, column] = value if abs(value) > EPS else 0.0

    write(shares_col, total)
    for c, (invested_col, cost_col) in bucket_cols.items():
        invested, held = buckets[c]
        write(invested_col, invested)
        write(cost_col, invested / held if held > EPS else 0.0)
    invest_col, broker_shares_col, average_col = broker_cols[broker]
    invested, held = positions[broker]
    write(invest_col, invested)
    write(broker_shares_col, held)
    write(average_col, invested / held if held > EPS else 0.0)

    if mode != "delta" or side == "Buy":
        df[date_col] = df[date_col].astype(object)
        df.at[idx, date_col] = date
    return update_totals(df)


def update_totals(df):
    """Ricalcola le colonne Total Invested, riportate solo sulla prima riga."""
    df = df.copy()
    for c in CURRENCIES:
        invested = df[find_column(df, f"Invested ({c})")].map(to_number).sum()
        total_col = find_column(df, f"Total Invested ({c})")
        df[total_col] = float("nan")
        if len(df):
            df.loc[df.index[0], total_col] = round(invested, 6)
    return df


def save_csv(text, path):
    """Scrive il CSV senza lasciare un file a metà se la scrittura si interrompe."""
    temporary = f"{path}.tmp"
    with open(temporary, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    os.replace(temporary, path)


def evaluate_portfolio(df, quotes, rates):
    """Calcola valore e guadagno in EUR di ogni titolo.

    quotes: simbolo -> (prezzo, valuta); un simbolo assente non ha prezzo.
    rates: valuta -> cambio verso EUR; una valuta assente non è convertibile.
    I valori che non si possono calcolare restano vuoti (NaN), mai zero.
    """
    nan = float("nan")
    usd_rate = rates.get("USD", nan)
    rows = []
    for _, row in df.iterrows():
        symbol = row["Symbol"]
        if pd.isna(symbol) or not str(symbol).strip() or symbol == FOREX_SYMBOL:
            continue
        shares = to_number(row.get("Shares"))
        invested_usd = to_number(row.get("Invested (USD)"))
        invested_eur = to_number(row.get("Invested (EUR)"))
        invested = invested_eur + (invested_usd * usd_rate if invested_usd else 0.0)
        price, currency = quotes.get(symbol, (nan, "EUR"))
        price_eur = price * rates.get(currency, nan)
        value = shares * price_eur if shares else 0.0
        gain = value - invested
        cost = invested / shares if shares else 0.0
        rows.append(
            {
                "Symbol": symbol,
                "Category": row["Category"],
                "BEGINNING: Invested Capital (EUR)": invested,
                "TODAY: Invested Capital (EUR)": value,
                "Shares": shares,
                "Share Value (USD)": price if currency == "USD" else price_eur / usd_rate,
                "Share Value (EUR)": price_eur,
                "Share Cost (USD)": cost / usd_rate,
                "Share Cost (EUR)": cost,
                "Gain (EUR)": gain,
                "Gain %": gain / invested * 100 if invested else 0.0,
            }
        )
    return pd.DataFrame(rows)
