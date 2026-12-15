"""Free multi-provider live crypto price tracker, FX converter, and historical data backfill."""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Awaitable, Callable, Dict, List, Optional

import httpx

from backend.storage import StorageManager

logger = logging.getLogger("Kryptotracker.prices")

DEFAULT_WATCHLIST = ["BTC", "ETH", "SOL", "XRP", "ADA", "SUI", "LINK"]

COINGECKO_ID_MAP: Dict[str, str] = {
    "BTC": "bitcoin",
    "ETH": "ethereum",
    "SOL": "solana",
    "SUI": "sui",
    "ADA": "cardano",
    "DOT": "polkadot",
    "XRP": "ripple",
    "DOGE": "dogecoin",
    "AVAX": "avalanche-2",
    "LINK": "chainlink",
    "MATIC": "polygon-ecosystem-token",
    "POL": "polygon-ecosystem-token",
    "ATOM": "cosmos",
    "LTC": "litecoin",
    "UNI": "uniswap",
    "ALGO": "algorand",
    "XLM": "stellar",
    "VET": "vechain",
    "FIL": "filecoin",
    "ICP": "internet-computer",
    "NEAR": "near",
    "HBAR": "hedera-hashgraph",
    "USDC": "usd-coin",
    "USDT": "tether",
    "BNB": "binancecoin",
}

DEFAULT_FX_RATES: Dict[str, float] = {
    "EUR": 1.0,
    "USD": 1.08,
    "CHF": 0.94,
    "GBP": 0.85,
}


class PriceTracker:
    """Fetches live crypto prices & historical candles from free sources and persists them in SQLite."""

    def __init__(self, storage: StorageManager):
        self.storage = storage
        self.latest_prices: Dict[str, Dict[str, Any]] = storage.get_latest_prices_from_db()
        self.fx_rates: Dict[str, float] = dict(DEFAULT_FX_RATES)  # 1 EUR = X <currency>
        self._fx_updated_at: float = 0.0
        self.last_updated: Optional[int] = None
        self.active_sources: List[str] = []
        self._running = False
        self._broadcast_cb: Optional[Callable[[Dict[str, Any]], Awaitable[None]]] = None

    def set_broadcast_callback(self, cb: Callable[[Dict[str, Any]], Awaitable[None]]) -> None:
        self._broadcast_cb = cb

    def get_watchlist(self) -> List[str]:
        stored = self.storage.get_setting("watchlist")
        if isinstance(stored, list) and stored:
            return sorted(list({str(s).strip().upper() for s in stored if str(s).strip()}))
        return list(DEFAULT_WATCHLIST)

    def set_watchlist(self, symbols: List[str]) -> List[str]:
        cleaned = sorted(list({str(s).strip().upper() for s in symbols if str(s).strip()}))
        self.storage.set_setting("watchlist", cleaned)
        return cleaned

    def get_tracked_symbols(self) -> List[str]:
        wl = set(self.get_watchlist())
        active = set(self.storage.get_active_assets())
        plans = {p["asset"].upper() for p in self.storage.get_savings_plans() if p.get("asset")}
        return sorted(wl | active | plans)

    async def refresh_fx_rates(self, client: Optional[httpx.AsyncClient] = None) -> Dict[str, float]:
        """Fetch free ECB reference FX rates from Frankfurter.app (cached 1h)."""
        now = time.time()
        if now - self._fx_updated_at < 3600 and self._fx_updated_at > 0:
            return self.fx_rates

        url = "https://api.frankfurter.app/latest?from=EUR&to=USD,CHF,GBP"
        try:
            if client is None:
                async with httpx.AsyncClient(timeout=8.0) as c:
                    resp = await c.get(url)
            else:
                resp = await client.get(url)
            if resp.status_code == 200:
                data = resp.json()
                rates = data.get("rates", {})
                self.fx_rates = {
                    "EUR": 1.0,
                    "USD": float(rates.get("USD") or DEFAULT_FX_RATES["USD"]),
                    "CHF": float(rates.get("CHF") or DEFAULT_FX_RATES["CHF"]),
                    "GBP": float(rates.get("GBP") or DEFAULT_FX_RATES["GBP"]),
                }
                self._fx_updated_at = now
        except Exception as e:
            logger.debug(f"FX rate fetch fallback used: {e}")
        return self.fx_rates

    def convert_to_eur_rate(self, currency: str) -> float:
        """Return multiplier: 1 <currency> = X EUR."""
        cur = currency.strip().upper()
        if cur == "EUR":
            return 1.0
        eur_to_cur = self.fx_rates.get(cur) or DEFAULT_FX_RATES.get(cur) or 1.0
        return 1.0 / eur_to_cur if eur_to_cur > 0 else 1.0

    # --- Live Price Providers ---

    async def _fetch_freecryptoapi(
        self, symbols: List[str], client: httpx.AsyncClient
    ) -> Dict[str, Dict[str, Any]]:
        api_key = str(self.storage.get_setting("freecryptoapi_key", "") or "").strip()
        if not api_key or not symbols:
            return {}
        results: Dict[str, Dict[str, Any]] = {}
        eur_per_usd = self.convert_to_eur_rate("USD")
        try:
            joined = "+".join(symbols)
            resp = await client.get(
                f"https://api.freecryptoapi.com/v1/getData?symbol={joined}",
                headers={"Authorization": f"Bearer {api_key}"},
            )
            if resp.status_code != 200:
                return {}
            payload = resp.json()
            items = payload.get("symbols") or payload.get("data") or ([payload] if "symbol" in payload else [])
            if isinstance(items, dict):
                items = [items]
            for item in items:
                if not isinstance(item, dict):
                    continue
                sym = str(item.get("symbol", "")).upper().strip()
                if not sym:
                    continue
                usd = float(item.get("last") or item.get("price") or 0)
                if usd <= 0:
                    continue
                results[sym] = {
                    "symbol": sym,
                    "usd": usd,
                    "eur": usd * eur_per_usd,
                    "change24h": float(item.get("daily_change_percentage") or item.get("change_24h") or 0),
                    "marketCap": float(item.get("market_cap") or 0),
                    "volume24h": float(item.get("volume") or 0),
                    "source": "FreeCryptoAPI",
                }
        except Exception as e:
            logger.debug(f"FreeCryptoAPI fetch failed: {e}")
        return results

    async def _fetch_binance(
        self, symbols: List[str], client: httpx.AsyncClient
    ) -> Dict[str, Dict[str, Any]]:
        if not symbols:
            return {}
        results: Dict[str, Dict[str, Any]] = {}
        eur_per_usd = self.convert_to_eur_rate("USD")
        try:
            # Fetch all 24h tickers in one free unauthenticated call
            resp = await client.get("https://api.binance.com/api/v3/ticker/24hr")
            if resp.status_code != 200:
                return {}
            tickers = {t["symbol"]: t for t in resp.json() if isinstance(t, dict) and "symbol" in t}
            for sym in symbols:
                if sym in ("USDT", "USDC"):
                    usd = 1.0
                    results[sym] = {
                        "symbol": sym,
                        "usd": usd,
                        "eur": usd * eur_per_usd,
                        "change24h": 0.0,
                        "marketCap": 0.0,
                        "volume24h": 0.0,
                        "source": "Binance",
                    }
                    continue

                t_eur = tickers.get(f"{sym}EUR")
                t_usdt = tickers.get(f"{sym}USDT")
                if not t_eur and not t_usdt:
                    continue

                eur = float(t_eur["lastPrice"]) if t_eur else 0.0
                usd = float(t_usdt["lastPrice"]) if t_usdt else 0.0
                if eur == 0.0 and usd > 0:
                    eur = usd * eur_per_usd
                if usd == 0.0 and eur > 0:
                    usd = eur / eur_per_usd if eur_per_usd > 0 else eur * 1.08

                ref = t_eur or t_usdt
                results[sym] = {
                    "symbol": sym,
                    "eur": eur,
                    "usd": usd,
                    "change24h": float(ref.get("priceChangePercent") or 0),
                    "marketCap": 0.0,
                    "volume24h": float(ref.get("quoteVolume") or 0),
                    "source": "Binance",
                }
        except Exception as e:
            logger.debug(f"Binance fetch failed: {e}")
        return results

    async def _fetch_cryptocompare(
        self, symbols: List[str], client: httpx.AsyncClient
    ) -> Dict[str, Dict[str, Any]]:
        if not symbols:
            return {}
        results: Dict[str, Dict[str, Any]] = {}
        try:
            fsyms = ",".join(symbols)
            resp = await client.get(
                f"https://min-api.cryptocompare.com/data/pricemultifull?fsyms={fsyms}&tsyms=EUR,USD"
            )
            if resp.status_code != 200:
                return {}
            raw = resp.json().get("RAW", {})
            for sym in symbols:
                entry = raw.get(sym)
                if not entry:
                    continue
                eur_data = entry.get("EUR", {})
                usd_data = entry.get("USD", {})
                eur = float(eur_data.get("PRICE") or 0)
                usd = float(usd_data.get("PRICE") or 0)
                if eur == 0 and usd == 0:
                    continue
                results[sym] = {
                    "symbol": sym,
                    "eur": eur,
                    "usd": usd,
                    "change24h": float(eur_data.get("CHANGEPCT24HOUR") or usd_data.get("CHANGEPCT24HOUR") or 0),
                    "marketCap": float(eur_data.get("MKTCAP") or 0),
                    "volume24h": float(eur_data.get("TOTALVOLUME24HTO") or 0),
                    "source": "CryptoCompare",
                }
        except Exception as e:
            logger.debug(f"CryptoCompare fetch failed: {e}")
        return results

    async def _fetch_coingecko(
        self, symbols: List[str], client: httpx.AsyncClient
    ) -> Dict[str, Dict[str, Any]]:
        mapped = {sym: COINGECKO_ID_MAP[sym] for sym in symbols if sym in COINGECKO_ID_MAP}
        if not mapped:
            return {}
        results: Dict[str, Dict[str, Any]] = {}
        try:
            ids_param = ",".join(set(mapped.values()))
            resp = await client.get(
                f"https://api.coingecko.com/api/v3/simple/price?ids={ids_param}"
                "&vs_currencies=eur,usd&include_24hr_change=true&include_market_cap=true&include_24hr_vol=true"
            )
            if resp.status_code != 200:
                return {}
            data = resp.json()
            for sym, cg_id in mapped.items():
                d = data.get(cg_id)
                if not d:
                    continue
                results[sym] = {
                    "symbol": sym,
                    "eur": float(d.get("eur") or 0),
                    "usd": float(d.get("usd") or 0),
                    "change24h": float(d.get("eur_24h_change") or 0),
                    "marketCap": float(d.get("eur_market_cap") or 0),
                    "volume24h": float(d.get("eur_24h_vol") or 0),
                    "source": "CoinGecko",
                }
        except Exception as e:
            logger.debug(f"CoinGecko fetch failed: {e}")
        return results

    async def refresh_prices(self, extra_symbols: Optional[List[str]] = None) -> Dict[str, Dict[str, Any]]:
        """Refresh prices for all tracked + extra symbols using free fallback cascade."""
        symbols = set(self.get_tracked_symbols())
        if extra_symbols:
            symbols |= {s.strip().upper() for s in extra_symbols if s.strip()}
        target_list = sorted(symbols)
        if not target_list:
            return self.latest_prices

        now_ts = int(time.time())
        merged: Dict[str, Dict[str, Any]] = {}
        sources_used: List[str] = []

        async with httpx.AsyncClient(timeout=12.0) as client:
            await self.refresh_fx_rates(client)

            # 1. FreeCryptoAPI (if user configured a free key)
            fca = await self._fetch_freecryptoapi(target_list, client)
            if fca:
                merged.update(fca)
                sources_used.append("FreeCryptoAPI")

            # 2. Binance Public API (free, no key)
            missing = [s for s in target_list if s not in merged]
            if missing:
                bn = await self._fetch_binance(missing, client)
                if bn:
                    merged.update(bn)
                    sources_used.append("Binance")

            # 3. CryptoCompare Public API
            missing = [s for s in target_list if s not in merged]
            if missing:
                cc = await self._fetch_cryptocompare(missing, client)
                if cc:
                    merged.update(cc)
                    sources_used.append("CryptoCompare")

            # 4. CoinGecko Public API
            missing = [s for s in target_list if s not in merged]
            if missing:
                cg = await self._fetch_coingecko(missing, client)
                if cg:
                    merged.update(cg)
                    sources_used.append("CoinGecko")

        if merged:
            points_to_save: List[Dict[str, Any]] = []
            for sym, pdata in merged.items():
                pdata["timestamp"] = now_ts
                self.latest_prices[sym] = pdata
                points_to_save.append(
                    {
                        "symbol": sym,
                        "timestamp": now_ts,
                        "price_eur": pdata["eur"],
                        "price_usd": pdata["usd"],
                        "change_24h": pdata.get("change24h", 0),
                        "market_cap": pdata.get("marketCap", 0),
                        "volume_24h": pdata.get("volume24h", 0),
                        "source": pdata.get("source", ""),
                    }
                )
            self.storage.record_price_points(points_to_save)
            self.last_updated = now_ts
            self.active_sources = sources_used

            if self._broadcast_cb:
                try:
                    await self._broadcast_cb(
                        {
                            "type": "prices",
                            "prices": self.latest_prices,
                            "fxRates": self.fx_rates,
                            "lastUpdated": self.last_updated,
                            "sources": self.active_sources,
                        }
                    )
                except Exception as e:
                    logger.debug(f"Price broadcast error: {e}")

        return self.latest_prices

    # --- Historical Backfill ---

    async def backfill_history(self, symbol: str, days: int = 365) -> int:
        """Fetch historical prices for a symbol from free Binance/CryptoCompare/CoinGecko endpoints."""
        sym = symbol.strip().upper()
        days = max(1, min(days, 2000))
        points: List[Dict[str, Any]] = []

        async with httpx.AsyncClient(timeout=15.0) as client:
            await self.refresh_fx_rates(client)
            eur_per_usd = self.convert_to_eur_rate("USD")
            usd_per_eur = 1.0 / eur_per_usd if eur_per_usd > 0 else 1.08

            # 1. For >1000 days (e.g. ALLE), try CryptoCompare first (supports up to 2000 daily bars)
            if days > 1000:
                try:
                    limit = min(days, 2000)
                    resp = await client.get(
                        f"https://min-api.cryptocompare.com/data/v2/histoday?fsym={sym}&tsym=EUR&limit={limit}"
                    )
                    if resp.status_code == 200:
                        arr = resp.json().get("Data", {}).get("Data", [])
                        for bar in arr:
                            close_eur = float(bar.get("close") or 0)
                            if close_eur > 0:
                                points.append(
                                    {
                                        "symbol": sym,
                                        "timestamp": int(bar["time"]),
                                        "price_eur": close_eur,
                                        "price_usd": close_eur * usd_per_eur,
                                        "volume_24h": float(bar.get("volumeto") or 0),
                                        "source": "CryptoCompare-History",
                                    }
                                )
                except Exception as e:
                    logger.debug(f"CryptoCompare long history failed for {sym}: {e}")

            # 2. Try Binance Klines (1h for <=7d, 1d for >7d, up to 1000 candles)
            if not points:
                interval = "1h" if days <= 7 else "1d"
                limit = min(days * 24, 1000) if days <= 7 else min(days, 1000)
                for quote, is_eur in [(f"{sym}EUR", True), (f"{sym}USDT", False)]:
                    try:
                        resp = await client.get(
                            f"https://api.binance.com/api/v3/klines?symbol={quote}&interval={interval}&limit={limit}"
                        )
                        if resp.status_code == 200:
                            klines = resp.json()
                            if isinstance(klines, list) and klines:
                                for k in klines:
                                    ts = int(k[0] // 1000)
                                    close_price = float(k[4])
                                    vol = float(k[7])
                                    p_eur = close_price if is_eur else close_price * eur_per_usd
                                    p_usd = close_price * usd_per_eur if is_eur else close_price
                                    points.append(
                                        {
                                            "symbol": sym,
                                            "timestamp": ts,
                                            "price_eur": p_eur,
                                            "price_usd": p_usd,
                                            "volume_24h": vol,
                                            "source": "Binance-History",
                                        }
                                    )
                                break
                    except Exception as e:
                        logger.debug(f"Binance klines failed for {quote}: {e}")

            # 3. Fallback: CryptoCompare histoday / histohour
            if not points:
                try:
                    endpoint = "histohour" if days <= 7 else "histoday"
                    limit = min(days * 24, 1000) if days <= 7 else min(days, 2000)
                    resp = await client.get(
                        f"https://min-api.cryptocompare.com/data/v2/{endpoint}?fsym={sym}&tsym=EUR&limit={limit}"
                    )
                    if resp.status_code == 200:
                        arr = resp.json().get("Data", {}).get("Data", [])
                        for bar in arr:
                            close_eur = float(bar.get("close") or 0)
                            if close_eur > 0:
                                points.append(
                                    {
                                        "symbol": sym,
                                        "timestamp": int(bar["time"]),
                                        "price_eur": close_eur,
                                        "price_usd": close_eur * usd_per_eur,
                                        "volume_24h": float(bar.get("volumeto") or 0),
                                        "source": "CryptoCompare-History",
                                    }
                                )
                except Exception as e:
                    logger.debug(f"CryptoCompare history failed for {sym}: {e}")

            # 4. Fallback: CoinGecko market_chart
            if not points and sym in COINGECKO_ID_MAP:
                try:
                    cg_id = COINGECKO_ID_MAP[sym]
                    resp = await client.get(
                        f"https://api.coingecko.com/api/v3/coins/{cg_id}/market_chart?vs_currency=eur&days={min(days, 365)}"
                    )
                    if resp.status_code == 200:
                        for ts_ms, p_eur in resp.json().get("prices", []):
                            points.append(
                                {
                                    "symbol": sym,
                                    "timestamp": int(ts_ms // 1000),
                                    "price_eur": float(p_eur),
                                    "price_usd": float(p_eur) * usd_per_eur,
                                    "source": "CoinGecko-History",
                                }
                            )
                except Exception as e:
                    logger.debug(f"CoinGecko history failed for {sym}: {e}")

            # 5. Stablecoin fallback (USDT / USDC)
            if not points and sym in ("USDT", "USDC"):
                now_ts = int(time.time())
                step = 3600 if days <= 7 else 86400
                count = min(days * 24, 168) if days <= 7 else min(days, 2000)
                p_eur = 1.0 * eur_per_usd
                for idx in range(count, -1, -1):
                    points.append(
                        {
                            "symbol": sym,
                            "timestamp": now_ts - idx * step,
                            "price_eur": p_eur,
                            "price_usd": 1.0,
                            "source": "FX-Stablecoin",
                        }
                    )

        if points:
            return self.storage.record_price_points(points)
        return 0

    async def backfill_symbols(self, symbols: List[str], days: int = 365) -> int:
        """Backfill historical prices for multiple symbols concurrently (bounded)."""
        cleaned = sorted({s.strip().upper() for s in symbols if s and s.strip()})
        if not cleaned:
            return 0
        sem = asyncio.Semaphore(4)

        async def _worker(sym: str) -> int:
            async with sem:
                try:
                    return await self.backfill_history(sym, days=days)
                except Exception as e:
                    logger.debug(f"Batch backfill failed for {sym}: {e}")
                    return 0

        counts = await asyncio.gather(*(_worker(sym) for sym in cleaned))
        return sum(counts)

    async def run_loop(self) -> None:
        self._running = True
        # Initial quick fetch on startup
        try:
            await self.refresh_prices()
        except Exception as e:
            logger.warning(f"Initial price fetch failed: {e}")

        while self._running:
            interval = int(self.storage.get_setting("poll_interval_seconds", 60) or 60)
            interval = max(15, min(interval, 3600))
            await asyncio.sleep(interval)
            if not self._running:
                break
            try:
                await self.refresh_prices()
            except Exception as e:
                logger.warning(f"Price polling error: {e}")

    def stop(self) -> None:
        self._running = False
