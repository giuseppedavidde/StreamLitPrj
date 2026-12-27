"""Writes test/fixtures/golden.json with the real Python modules and synthetic data. No network."""

import io
import json
import math
import random
import sys
import types
from pathlib import Path

import numpy as np
import pandas as pd
import pycoingecko

EXT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EXT.parent))

from modules import collect_data_utils, crypto_ta_utils  # noqa: E402
from modules.editor_utils import calculate_dca_update  # noqa: E402
from modules.portfolio_utils import aggregate_portfolio, filter_crypto_df  # noqa: E402


def clean(value):
    """JSON has no NaN: write null."""
    if isinstance(value, dict):
        return {key: clean(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(item) for item in value]
    if isinstance(value, (float, np.floating)):
        return None if math.isnan(value) else float(value)
    if isinstance(value, np.integer):
        return int(value)
    return value


def offline(*_args, **_kwargs):
    raise RuntimeError("offline")


pycoingecko.CoinGeckoAPI = offline


# --- Technical analysis ---

def make_bars(days, seed, shape="random"):
    rng = random.Random(seed)
    dates = pd.date_range("2020-01-01", periods=days, freq="D")
    price = 100.0
    bars = []
    for index, date in enumerate(dates):
        if shape == "constant":
            price = 50.0
        elif shape == "rising":
            price = 10.0 + index * 0.5
        else:
            price = max(1.0, price * (1 + rng.uniform(-0.06, 0.062)))
        spread = 0.0 if shape == "constant" else rng.uniform(0.0, 0.08)
        bars.append({
            "date": date.strftime("%Y-%m-%d"), "close": price, "high": price * (1 + spread / 2),
            "low": price * (1 - spread / 2), "volume": rng.randint(1000, 500000),
        })
    if shape == "gaps":
        # Two full weeks and some single days are absent.
        bars = [bar for i, bar in enumerate(bars) if not (100 <= i < 121) and i % 37 != 0]
    return bars


def frame_of(bars):
    return pd.DataFrame(
        {name.capitalize(): [bar[name] for bar in bars] for name in ("close", "high", "low", "volume")},
        index=pd.DatetimeIndex([bar["date"] for bar in bars], tz="UTC"),
    )


def sampled(series):
    values = list(series)
    size = len(values)
    keep = sorted(set(range(0, size, 7)) | set(range(max(0, size - 5), size)) | set(range(min(size, 20))))
    return [[i, values[i]] for i in keep]


def ta_case(name, bars):
    frame = frame_of(bars)

    class FakeTicker:
        def __init__(self, symbol):
            self.symbol = symbol

        def history(self, period, interval):
            return frame.copy()

    crypto_ta_utils.yf.Ticker = FakeTicker
    close = frame["Close"]
    weekly = close.resample("W-SUN").last().to_frame()
    series = {
        "rsi": sampled(crypto_ta_utils.compute_rsi(frame)),
        "ema20": sampled(close.ewm(span=20, adjust=False).mean()),
        "ema50": sampled(close.ewm(span=50, adjust=False).mean()),
        "sma200": sampled(close.rolling(window=200).mean()),
        "weekly": sampled(weekly["Close"]),
        "rsiW": sampled(crypto_ta_utils.compute_rsi(weekly)),
        "ema20W": sampled(weekly["Close"].ewm(span=20, adjust=False).mean()),
        "sma200W": sampled(weekly["Close"].rolling(window=200).mean()),
    }
    results = {symbol: crypto_ta_utils.get_crypto_ta(symbol) for symbol in ("BTC", "SOL")}
    return {"name": name, "bars": bars, "series": series, "results": results}


TA = [
    ta_case("1900 days", make_bars(1900, 1)),
    ta_case("300 days", make_bars(300, 2)),
    ta_case("49 days", make_bars(49, 3)),
    ta_case("missing weeks", make_bars(400, 4, "gaps")),
    ta_case("constant price", make_bars(260, 5, "constant")),
    ta_case("always increasing", make_bars(320, 6, "rising")),
]


# --- Multiplier thresholds ---

def around(threshold, step):
    return [threshold - step, threshold, threshold + step]


def multiplier_cases():
    nan = float("nan")
    cases = []

    def add(symbol, price=100.0, rsi=nan, ema=nan, wma=nan, mayer=nan):
        result = crypto_ta_utils.get_dca_multiplier(
            symbol, np.float64(price), np.float64(rsi), np.float64(ema), np.float64(wma), np.float64(mayer))
        cases.append({"symbol": symbol, "args": [price, rsi, ema, wma, mayer], "expected": result})

    for symbol in ("BTC", "ETH"):
        for price in around(105.0, 0.01):
            add(symbol, price=price, wma=100.0)
        for mayer in around(0.8, 0.005) + around(2.4, 0.005):
            add(symbol, mayer=mayer)
        for rsi in around(40, 0.05) + around(75, 0.05):
            add(symbol, rsi=rsi)
        add(symbol, rsi=80.0, mayer=3.125)
        add(symbol)
    for rsi in around(30, 0.05) + around(40, 0.05) + around(70, 0.05):
        add("SOL", rsi=rsi)
    for price in around(100.0, 0.01):
        add("SOL", price=price, ema=100.0)
    for mayer in around(0.8, 0.005) + around(2.0, 0.005):
        add("SOL", mayer=mayer)
    add("SOL", rsi=85.0, mayer=2.5)
    return cases


# --- Bitpanda import ---

HEADER = ('"Transaction ID","Timestamp","Transaction Type","In/Out","Amount Fiat","Fiat","Amount Asset","Asset",'
          '"Asset market price","Asset market price currency","Asset class","Product ID","Fee","Fee asset"')


def bitpanda_csv(rows):
    preamble = [f'"Synthetic export line {i}"' for i in range(6)]
    lines = []
    for index, (trans_id, kind, fiat, amount, asset) in enumerate(rows):
        lines.append(",".join([
            trans_id, f"2024-0{1 + index % 9}-1{index % 9}T10:00:00+01:00", kind, "incoming", fiat, "EUR", amount,
            asset, "-", "-", "Cryptocurrency", "1", "-", "-",
        ]))
    return "\n".join(preamble + [HEADER] + lines) + "\n"


XRP_START = "T80949796-c9a0-46d1-9e07-09d63d79b6e4"
ROWS = [
    ("T001", "buy", "100.00", "0.00200000", "BTC"),
    ("T002", "deposit", "-", "0.01000000", "BTC"),
    ("T003", "sell", "40.00", "0.00050000", "BTC"),
    ("T004", "withdrawal", "20.00", "0.00030000", "BTC"),
    ("T005", "buy", "50.00", "600.00000000", "DOGE"),
    ("T006", "buy", "200.00", "2.00000000", "SOL"),
    ("T007", "reward", "-", "0.01000000", "SOL"),
    ("T008", "stake", "-", "1.00000000", "SOL"),
    ("T009", "transfer", "-", "1.00000000", "ADA"),
    ("T010", "buy", "30.00", "-", "ADA"),
    ("T011", "buy", "70.00", "150.00000000", "ADA"),
    ("T100", "buy", "10.00", "20.00000000", "XRP"),
    (XRP_START, "buy", "25.00", "40.00000000", "XRP"),
    ("T90000000", "buy", "35.00", "50.00000000", "XRP"),
    ("T012", "buy", "90.00", "0.03000000", "ETH"),
    ("T013", "deposit", "500.00", "500.00", "EUR"),
]


def import_case(name, rows):
    text = bitpanda_csv(rows)
    real = collect_data_utils.pd

    def read_csv(*args, **kwargs):
        frame = pd.read_csv(*args, **kwargs)
        # pandas 3 reads `row[0]` as a label: give the columns integer names.
        return frame.set_axis(range(frame.shape[1]), axis=1)

    collect_data_utils.pd = types.SimpleNamespace(read_csv=read_csv, errors=pd.errors)
    try:
        data = collect_data_utils.collect_bitpanda_data(io.StringIO(text))
    finally:
        collect_data_utils.pd = real
    frame = pd.DataFrame(collect_data_utils.sort_data_by_asset(data))
    for column in ("amount_asset_collect", "amount_fiat_collect", "asset_market_price_collect"):
        frame[column] = pd.to_numeric(frame[column], errors="coerce")
    filtered = filter_crypto_df(frame)
    grouped = aggregate_portfolio(filtered)
    return {
        "name": name,
        "text": text,
        "filtered": sorted(
            [[r.trans_id_collect, r.asset_collect, r.amount_asset_collect, r.amount_fiat_collect]
             for r in filtered.itertuples()], key=lambda item: item[0]),
        "grouped": [[r.asset_collect, r.amount_asset_collect, r.amount_fiat_collect, r.median_price]
                    for r in grouped.itertuples()],
    }


IMPORTS = [import_case("all rules", ROWS), import_case("no BTC", [row for row in ROWS if row[4] != "BTC"])]


# --- Transactions ---

PORTFOLIO = (
    "Symbol;Name;Shares;Share Cost (EUR);Invested (EUR);Last Update (Buy/Sell);Last Update (Staking)\n"
    "BTC;Bitcoin;0.0653371309999999;34000.5;2221.5;2024-01-02;\n"
    "SOL;Solana;3.5;80.0;280.0;;\n"
)


def transaction_case(name, symbol, invested, quantity, staking):
    frame = collect_data_utils.load_portfolio_snapshot(io.StringIO(PORTFOLIO))
    # pandas 3 reads an empty date column as float64 and then refuses a text value.
    for column in ("date_last_update_buy", "date_last_update_staking"):
        frame[column] = frame[column].astype(object)
    out = calculate_dca_update(frame,symbol, invested, quantity, is_staking=staking, update_date="2026-02-03")

    def text(value):
        return value if isinstance(value, str) else ""

    return {
        "name": name,
        "transaction": {"symbol": symbol, "invested": invested, "quantity": quantity, "staking": staking, "date": "2026-02-03"},
        "expected": [
            [r["asset_collect"], r["amount_asset_collect"], r["median_price"], r["amount_fiat_collect"],
             text(r["date_last_update_buy"]), text(r["date_last_update_staking"])]
            for _, r in out.iterrows()
        ],
    }


TRANSACTIONS = [
    transaction_case("buy", "BTC", 100.0, 0.0012, False),
    transaction_case("sale", "SOL", -90.0, -1.0, False),
    transaction_case("staking", "SOL", 4.2, 0.05, True),
    transaction_case("new asset", "ADA", 55.0, 120.0, False),
    transaction_case("new asset with staking", "DOT", 3.0, 0.5, True),
    transaction_case("full sale", "SOL", -300.0, -3.5, False),
]

OUTPUT = EXT / "test" / "fixtures" / "golden.json"
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text(json.dumps(clean({
    "ta": TA, "multipliers": multiplier_cases(), "imports": IMPORTS,
    "portfolio": PORTFOLIO, "transactions": TRANSACTIONS,
}), allow_nan=False, separators=(",", ":")), encoding="utf-8")
print(f"[golden] {OUTPUT}")
