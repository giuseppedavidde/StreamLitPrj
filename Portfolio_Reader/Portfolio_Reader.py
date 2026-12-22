from modules import general_utils
from modules.general_utils import glob, os, np, pd, dt, go, sp, yf
from modules import portfolio_utils, stock_utils

# from modules.llm_utils import ... (Removed)

import warnings
from datetime import datetime as dtm
import requests
import streamlit as st
from dotenv import load_dotenv

# Carica variabili d'ambiente
load_dotenv()

# Import Agents
try:
    from agents.ai_provider import AIProvider
    from agents.cloud_manager import CloudManager
    from agents.cloud_ui import render_cloud_sync_ui
except ImportError as e:
    st.error(f"Modulo 'agents' non trovato o errore importazione: {e}")
    AIProvider = None
    CloudManager = None

    def render_cloud_sync_ui(DATA_FILE, is_sidebar=True, session_data_key=None):
        st.error("Funzione Cloud UI non disponibile")


st.set_page_config(page_title="ETF/Stock Evaluation Dashboard", layout="wide")
st.title("ETF/Stock Evaluation Dashboard 📈")
st.caption(
    "Analyze and visualize your ETF/Stock portfolio and DCA strategies interactively."
)

DATA_FILE = "My_Portfolio.csv"


@st.cache_data(ttl=900, show_spinner=False)
def fetch_quote(symbol):
    """Ultimo prezzo e valuta, riletti da Yahoo al massimo ogni 15 minuti."""
    return stock_utils.get_latest_quote(symbol)


# --- 1. SIDEBAR: AI CONFIGURATION ---
st.sidebar.header("🤖 Configurazione AI")
with st.sidebar.expander("Settings AI", expanded=False):
    if AIProvider:
        provider, model = AIProvider.render_streamlit_sidebar()
        if st.button("Applica Configurazione AI"):
            try:
                st.session_state["ai_provider"] = AIProvider(
                    provider_type=provider, model_name=model
                )
                st.toast(f"AI Attivata: {provider} ({model})", icon="🟢")
            except Exception as e:
                st.error(f"Errore Init AI: {e}")

# --- 2. SIDEBAR: CLOUD SYNC ---
render_cloud_sync_ui(DATA_FILE, is_sidebar=True, session_data_key="portfolio_cloud_data")

# --- 3. SIDEBAR: CHAT ---
st.sidebar.divider()
st.sidebar.header("💬 Chat Assistant")

if "ai_provider" in st.session_state and st.session_state["ai_provider"]:
    # Init chat history
    if "chat_history" not in st.session_state:
        st.session_state.chat_history = []

    # Show chat
    with st.sidebar.expander("Conversazione", expanded=True):
        if st.button("🗑️ Pulisci Chat"):
            st.session_state.chat_history = []
            st.rerun()

        for msg in st.session_state.chat_history:
            with st.chat_message(msg["role"]):
                st.write(msg["content"])

        # Files Uploader
        uploaded_files = st.file_uploader(
            "Allega file (Immagini/PDF)",
            type=["png", "jpg", "jpeg", "pdf"],
            accept_multiple_files=True,
            key="chat_file_uploader",
        )

        if user_prompt := st.chat_input(
            "Chiedi al Portfolio Advisor...", key="sidebar_chat_input"
        ):
            # Prepare message content
            display_msg = user_prompt
            if uploaded_files:
                display_msg += f"\n\n📎 *{len(uploaded_files)} file allegati*"

            st.session_state.chat_history.append(
                {"role": "user", "content": display_msg}
            )
            with st.chat_message("user"):
                st.write(display_msg)

            with st.chat_message("assistant"):
                with st.spinner("Thinking..."):
                    try:
                        # --- CONTEXT PREPARATION ---
                        system_msg = "Sei un consulente finanziario esperto."

                        # Data from Session State
                        # Priority: 1. Analyzed Table (df_invested_capital as CSV) 2. Raw File (Cloud Sync)

                        KEY_ANALYZED = "portfolio_analyzed_csv"
                        KEY_RAW = "portfolio_cloud_data"

                        data_context_str = ""

                        if (
                            KEY_ANALYZED in st.session_state
                            and st.session_state[KEY_ANALYZED]
                        ):
                            data_context_str = st.session_state[KEY_ANALYZED]
                            system_msg += "\n\nAnalizza la seguente tabella riassuntiva del portafoglio (DCA and Gain Analysis):\n"
                        elif KEY_RAW in st.session_state and st.session_state[KEY_RAW]:
                            data_context_str = st.session_state[KEY_RAW]
                            if isinstance(data_context_str, bytes):
                                data_context_str = data_context_str.decode("utf-8")
                            system_msg += "\n\nHai accesso ai dati grezzi del portafoglio (CSV):\n"

                        if data_context_str:
                            system_msg += f"""
                             {data_context_str}
                             
                             Rispondi alle domande dell'utente basandoti su questi dati.
                             Sii preciso e conciso. Rispondi in italiano.
                             """
                        else:
                            system_msg += " Non hai accesso ai dati del portafoglio al momento. Rispondi genericamente."

                        final_prompt_text = (
                            f"{system_msg}\n\nDOMANDA UTENTE: {user_prompt}"
                        )

                        # Construct Prompt (List if files present)
                        final_prompt = [final_prompt_text]

                        if uploaded_files:
                            for uploaded_file in uploaded_files:
                                bytes_data = uploaded_file.getvalue()
                                mime_type = uploaded_file.type
                                final_prompt.append(
                                    {"mime_type": mime_type, "data": bytes_data}
                                )

                        # If only text, pass string (cleaner debug)
                        if len(final_prompt) == 1:
                            final_prompt = final_prompt[0]

                        stream = (
                            st.session_state["ai_provider"]
                            .get_model()
                            .generate_stream(final_prompt)
                        )
                        response = st.write_stream(stream)
                        st.session_state.chat_history.append(
                            {"role": "assistant", "content": response}
                        )
                    except Exception as e:
                        st.error(f"Errore: {e}")
else:
    st.sidebar.info("Configura l'AI sopra per attivare la chat.")


# --- 4. MAIN: DATA LOADING ---
df_portfolio = None
import io

# Logic:
# 1. Check Cloud Data (Session State)
# 2. Check local DATA_FILE (Fallback)
# 3. Allow upload or default

KEY_DATA = "portfolio_cloud_data"

if KEY_DATA in st.session_state and st.session_state[KEY_DATA]:
    try:
        raw_data = st.session_state[KEY_DATA]
        if isinstance(raw_data, bytes):
            raw_data = io.BytesIO(raw_data)
        else:
            raw_data = io.StringIO(raw_data)

        df_portfolio = pd.read_csv(raw_data, sep=";")
        st.info("Using Cloud Data (In-Memory)")
    except Exception as e:
        st.error(f"Errore lettura dati cloud: {e}")

if df_portfolio is None and os.path.exists(DATA_FILE):
    # Only load local if no cloud data
    try:
        df_portfolio = pd.read_csv(
            DATA_FILE, sep=";"
        )  # Assuming semicolon for this portfolio file
        st.info(f"Using Local Cache: {DATA_FILE}")
    except Exception as e:
        st.error(f"Errore lettura file locale {DATA_FILE}: {e}")

if df_portfolio is None:
    st.info(
        "Nessun portfolio trovato. Scaricalo da GitHub (menu a sinistra) o caricane uno."
    )
    uploaded_file = st.file_uploader("Carica Portfolio CSV (sep=;)", type=["csv"])
    if uploaded_file:
        df_portfolio = pd.read_csv(uploaded_file, sep=";")
        # If uploaded manually, maybe we treat as cloud data "draft"?
        # For now, stick to old behavior or just put in memory?
        # Let's put in memory so Push works
        csv_buffer = io.StringIO()
        df_portfolio.to_csv(csv_buffer, sep=";", index=False)
        st.session_state[KEY_DATA] = csv_buffer.getvalue()
        st.rerun()


# --- 5. DATA EDITING & MANAGEMENT ---
if df_portfolio is not None:
    st.sidebar.divider()
    st.sidebar.header("🛠️ Gestione Portfolio")

    with st.sidebar.expander("➕ Aggiungi Transazione", expanded=True):
        with st.container():  # Form removed to allow interactive UI (Currency Label)
            # Get Tickers for suggestions
            ticker_col_name = (
                "Symbol"
                if "Symbol" in df_portfolio.columns
                else df_portfolio.columns[0]
            )
            existing_tickers = sorted(
                df_portfolio[ticker_col_name].astype(str).unique().tolist()
            )

            # Selectbox for Ticker
            selected_ticker_opt = st.selectbox(
                "Seleziona Ticker",
                ["-- Seleziona --"] + existing_tickers + ["➕ NUOVO TICKER"],
            )

            new_ticker = ""
            if selected_ticker_opt == "➕ NUOVO TICKER":
                new_ticker = (
                    st.text_input("Inserisci Nuovo Ticker (es. VWCE.DE)")
                    .strip()
                    .upper()
                )
            elif selected_ticker_opt != "-- Seleziona --":
                new_ticker = selected_ticker_opt

            c1, c2 = st.columns(2)
            with c1:
                broker = st.selectbox(
                    "Broker", ["Trade Republic", "Flatex", "Others"], index=0
                )
            with c2:
                currency = st.radio(
                    "Valuta Transazione", ["EUR", "USD"], horizontal=True
                )

            mode = st.radio(
                "Modalità", ["Delta (Buy/Sell)", "Assoluto (Set)"], horizontal=True
            )

            if mode == "Delta (Buy/Sell)":
                txn_type = st.selectbox("Tipo", ["Buy", "Sell"], index=0)
            else:
                txn_type = "Buy"

            c3, c4 = st.columns(2)
            with c3:
                shares_label = (
                    "Totale Shares"
                    if mode == "Assoluto (Set)"
                    else "Quote (Shares)"
                )
                shares = st.number_input(
                    shares_label,
                    min_value=0.0,
                    value=0.0,
                    step=0.000001,
                    format="%.6f",
                )
            with c4:
                price_label = (
                    f"Prezzo Medio ({currency})"
                    if mode == "Assoluto (Set)"
                    else f"Prezzo per Quota ({currency})"
                )
                price_per_share = st.number_input(
                    price_label, min_value=0.0, value=0.0, step=0.01, format="%.2f"
                )

            txn_date = st.date_input("Data Transazione", value=pd.Timestamp.today())

            submitted = st.button("Aggiungi / Aggiorna")

            if submitted:
                if not new_ticker:
                    st.error("Seleziona o inserisci un Ticker valido.")
                elif shares <= 0:
                    st.error("Inserisci una quantità di quote valida (> 0).")
                elif price_per_share < 0:
                    st.error("Il prezzo non può essere negativo.")
                else:
                    try:
                        df_portfolio = portfolio_utils.apply_transaction(
                            df_portfolio,
                            symbol=new_ticker,
                            broker=broker,
                            currency=currency,
                            mode="delta" if mode == "Delta (Buy/Sell)" else "absolute",
                            side=txn_type,
                            shares=shares,
                            price=price_per_share,
                            date=txn_date.strftime("%Y-%m-%d"),
                            symbol_column=ticker_col_name,
                        )
                        csv_text = df_portfolio.to_csv(sep=";", index=False)
                        st.session_state[KEY_DATA] = csv_text
                        portfolio_utils.save_csv(csv_text, DATA_FILE)
                        st.toast(f"Aggiornato {new_ticker} ({currency})", icon="✅")
                        st.rerun()

                    except Exception as e:
                        st.error(f"Errore aggiornamento: {e}")

# --- 6. ANALYSIS LOGIC (Original Preserved) ---
if df_portfolio is not None:
    # --- User Inputs ---
    st.sidebar.divider()
    st.sidebar.header("Analysis Options")
    portfolio_mode = st.sidebar.radio(
        "Analysis Mode:", ["Single Stock", "Portfolio"], index=1
    )

    # Date selection
    today_ts = pd.Timestamp.today()

    # Fix: Ensure logic works. 'df_portfolio' (loaded) is our stock_under_test for Portfolio mode.
    # Note: df_portfolio might be all strings due to editor. Convert back numericals if needed?
    # The original code loaded it, then used existing types.
    # If loaded from CSV, it's inferred. If passed through astype(str) for editor, it is string.
    # We MUST reload or convert back for analysis.

    # Helper to convert back
    def safe_convert(df):
        df_new = df.copy()
        if "Formula Result" in df_new.columns:
            df_new = df_new.drop(columns=["Formula Result"])
        for col in df_new.columns:
            try:
                df_new[col] = pd.to_numeric(df_new[col])
            except:
                pass
        return df_new

    df_analysis = df_portfolio
    # Fallback to df_portfolio (loaded from disk/upload) if edited_df not yet defined (e.g. not expanded)
    # Actually edited_df is defined inside expander. If expander closed, it might NOT be in locals if st.data_editor not run?
    # st.data_editor runs even if not visible? No, if inside expander it runs.
    # If we are outside expander, use df_portfolio but need to convert types if we did astype(str).
    # Actually, let's just use the loaded df_portfolio and convert it.

    # Reload from disk to be safe for types? Or just cast.
    # Let's assume df_portfolio is raw loaded (good types) UNTIL we edit it.
    # But we did `df_portfolio = df_portfolio.astype(str)` BEFORE editor.
    # So we need to re-read or convert.

    # Better approach:
    # 1. Load `df_raw` from CSV (good types).
    # 2. `df_str` = `df_raw.astype(str)` for editor.
    # 3. `edited_str` = st.data_editor(df_str).
    # 4. If using for analysis, try to parse `edited_str` back to numbers.

    # Re-conversion for analysis
    stock_under_test = df_analysis  # Rename for compatibility

    if portfolio_mode == "Portfolio":
        start_date = st.sidebar.date_input(
            "Start Date", value=today_ts - pd.DateOffset(years=3)
        )
    else:
        stock_symbol = st.sidebar.text_input("Enter Stock Ticker Symbol", value="AAPL")
        category = st.sidebar.selectbox(
            "Category", ["ETF", "Crypto", "Stock"], key="sidebar_category"
        )
        start_date = st.sidebar.date_input(
            "Start Date", value=today_ts - pd.DateOffset(years=3)
        )
        stock_under_test = stock_symbol

    end_date = st.sidebar.date_input("End Date", value=today_ts)
    end_date_str = end_date.strftime("%Y-%m-%d")

    # --- Data Collection ---
    if not isinstance(stock_under_test, pd.DataFrame):
        stock_data_object = stock_utils.get_stock_data(stock_under_test)

    # --- Main Analysis Logic ---
    if isinstance(stock_under_test, pd.DataFrame):
        st.subheader("Portfolio Overview")
        st.dataframe(stock_under_test)

        # --- DCA and Gain Calculations ---
        st.markdown("### Portfolio DCA and Gain Analysis")

        # Ensure 'Category' column
        if "Category" not in stock_under_test.columns:
            st.error("Column 'Category' missing in portfolio.")
            st.stop()

        quotes = {}
        for symbol in stock_under_test["Symbol"].dropna():
            if str(symbol).strip() and symbol != portfolio_utils.FOREX_SYMBOL:
                try:
                    quotes[symbol] = fetch_quote(str(symbol))
                except Exception as e:
                    print(f"Prezzo non disponibile per {symbol}: {e}")

        rates = {"EUR": 1.0}
        for quote_currency in {"USD"} | {c for _, c in quotes.values()}:
            if quote_currency in rates:
                continue
            # Yahoo quota Londra in penny (GBp)
            base = "GBP" if quote_currency == "GBp" else quote_currency
            try:
                rate = fetch_quote(f"{base}EUR=X")[0]
                rates[quote_currency] = rate / 100 if quote_currency == "GBp" else rate
            except Exception as e:
                print(f"Cambio non disponibile per {quote_currency}: {e}")

        analysis = portfolio_utils.evaluate_portfolio(stock_under_test, quotes, rates)
        if analysis.empty:
            st.info("Il portafoglio non contiene titoli.")
            st.stop()

        if "USD" not in rates:
            st.error(
                "Cambio USD/EUR non disponibile: le posizioni in dollari "
                "sono escluse dai totali."
            )
        complete = analysis["Gain (EUR)"].notna()
        if not complete.all():
            st.warning(
                "Prezzo o cambio non disponibile, titoli esclusi dai totali: "
                + ", ".join(analysis.loc[~complete, "Symbol"])
            )

        invested_col = "BEGINNING: Invested Capital (EUR)"
        today_col = "TODAY: Invested Capital (EUR)"
        valued = analysis[complete]
        capital_by_category = valued.groupby("Category")[invested_col].sum().to_dict()
        capital_by_category_today = valued.groupby("Category")[today_col].sum().to_dict()

        df_invested_capital = analysis.drop(columns="Category")
        st.dataframe(df_invested_capital, width="stretch")

        # Salva la tabella per il Chat Assistant
        st.session_state["portfolio_analyzed_csv"] = df_invested_capital.to_csv(
            index=False
        )

        # Totals
        invested_capital_invested = valued[invested_col].sum()
        total_gain = valued["Gain (EUR)"].sum()

        st.metric("Total Invested (EUR)", f"{invested_capital_invested:,.2f}")
        st.metric("Total Return (EUR)", f"{total_gain:,.2f}")
        percentage_return = (
            (total_gain / invested_capital_invested) * 100
            if invested_capital_invested
            else 0
        )
        st.metric("Total Return %", f"{percentage_return:.2f}%")

        # Pie Charts Logic (Helper)
        def safe_create_pie_chart(labels, values, title_text):
            if not labels or not values or sum(values) == 0:
                st.info(f"No data to display for: {title_text}")
                return None
            fig = go.Figure(data=[go.Pie(labels=labels, values=values, hole=0.3)])
            fig.update_layout(title_text=title_text)
            return fig

        with st.expander("Show Invested Capital by Category Pie Charts"):
            c1, c2 = st.columns(2)
            with c1:
                st.markdown("#### BEGINNING")
                fig1 = safe_create_pie_chart(
                    list(capital_by_category.keys()),
                    list(capital_by_category.values()),
                    "Invested Capital per Category",
                )
                if fig1:
                    st.plotly_chart(fig1, width="stretch")

            with c2:
                st.markdown("#### TODAY")
                fig2 = safe_create_pie_chart(
                    list(capital_by_category_today.keys()),
                    list(capital_by_category_today.values()),
                    "Value per Category",
                )
                if fig2:
                    st.plotly_chart(fig2, width="stretch")

        with st.expander("Show Weights by Symbol in Each Category Pie Charts"):
            for category in capital_by_category.keys():
                if category == "Forex":
                    continue

                in_category = valued[valued["Category"] == category]
                cat_syms = in_category["Symbol"].tolist()
                cat_ws = in_category[invested_col].tolist()
                cat_ws_today = in_category[today_col].tolist()

                if cat_syms and sum(cat_ws) > 0:
                    st.markdown(f"**{category}**")
                    col_a, col_b = st.columns(2)
                    with col_a:
                        f3 = safe_create_pie_chart(
                            cat_syms, cat_ws, f"BEGINNING: {category}"
                        )
                        if f3:
                            st.plotly_chart(f3, width="stretch")
                    with col_b:
                        f4 = safe_create_pie_chart(
                            cat_syms, cat_ws_today, f"TODAY: {category}"
                        )
                        if f4:
                            st.plotly_chart(f4, width="stretch")

    else:
        # SINGLE STOCK MODE
        st.subheader(f"Stock Overview: {stock_under_test}")
        st.markdown("### Single Stock DCA and Gain Analysis")

        invested_capital_invested = st.number_input(
            "Insert how much you want to invest in EUR",
            min_value=0.0,
            value=1000.0,
            step=100.0,
        )
        start_date_dca = st.date_input(
            "Enter the start date for DCA Strategy", value=start_date
        )
        end_date_dca = st.date_input(
            "Enter the end date for DCA Strategy", value=end_date
        )

        # Adjust End Date Logic
        today_dt = pd.Timestamp.today().normalize().date()
        if end_date_dca >= today_dt:
            temp_ticker = stock_utils.get_stock_data(stock_under_test)
            if temp_ticker is not None:
                hist = temp_ticker.history(period="5d")
                if not hist.empty:
                    last_trading_day = hist.index[-1].to_pydatetime().date()
                    if last_trading_day < end_date_dca:
                        st.warning(
                            f"End date adjusted to last trading day: {last_trading_day}"
                        )
                        end_date_dca = last_trading_day

        start_date_dca_str = start_date_dca.strftime("%Y-%m-%d")
        end_date_dca_str = end_date_dca.strftime("%Y-%m-%d")

        ma_period = st.number_input(
            "Moving Average Period (MA)", min_value=1, value=200, step=1
        )

        if category is None:
            category = st.sidebar.selectbox(
                "Category",
                ["ETF", "Crypto", "Stock"],
                key="single_stock_category_fallback",
            )

        # Get Data
        stock_data_dca_values = stock_utils.get_stock_with_date_index_data(
            stock_data=stock_data_object,
            category=category,
            start_date=start_date_dca_str,
            end_date=end_date_dca_str,
            ma_period=ma_period,
        )
        st.dataframe(stock_data_dca_values)

        if (
            stock_data_dca_values["stock_price"].isna().all()
            or "error" in stock_data_dca_values.columns
        ):
            st.error("No valid data found.")
        else:
            stock_data_dca_values = stock_data_dca_values.copy()
            if not isinstance(stock_data_dca_values.index, pd.DatetimeIndex):
                stock_data_dca_values.index = pd.to_datetime(
                    stock_data_dca_values.index
                )
            stock_data_dca_values = stock_data_dca_values.sort_index()

            fig = go.Figure()
            fig.add_trace(
                go.Scatter(
                    x=stock_data_dca_values.index,
                    y=stock_data_dca_values["stock_price"],
                    mode="lines",
                    name="Price",
                )
            )
            fig.add_trace(
                go.Scatter(
                    x=stock_data_dca_values.index,
                    y=stock_data_dca_values["MA200"],
                    mode="lines",
                    name=f"MA{ma_period}",
                )
            )
            fig.update_layout(
                title=f"{stock_under_test} Analysis", hovermode="x unified"
            )
            st.plotly_chart(fig, width="stretch")

# --- Footer ---
st.caption("Auto-generated Dashboard powered by Streamlit & Agents")
