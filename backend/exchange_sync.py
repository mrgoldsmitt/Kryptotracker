"""Free Read-Only Exchange API Sync Engine for Kryptotracker (Bitvavo, Bitpanda, Coinbase, Binance)."""

from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import time
import urllib.parse
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx

from backend.price_tracker import PriceTracker
from backend.storage import StorageManager

logger = logging.getLogger("Kryptotracker.exchange_sync")

SETTINGS_KEY = "exchange_api_configs"

FIAT_CURRENCIES = {"EUR", "USD", "CHF", "GBP", "EURC", "EURCV"}
STABLECOINS_USD = {"USDT", "USDC", "BUSD", "DAI", "FDUSD"}

ASSET_ALIASES: Dict[str, str] = {
    "MATIC": "POL",
    "RENDER": "RNDR",
    "CGLD": "CELO",
    "REP": "REPV2",
    "ETH2": "ETH",
    "WETH": "ETH",
    "STETH": "ETH",
}


def normalize_asset(asset: str) -> str:
    clean = (asset or "").strip().upper()
    return ASSET_ALIASES.get(clean, clean)


def _safe_float(value: Any, default: float = 0.0) -> float:
    if value is None or value == "":
        return default
    try:
        return float(str(value).replace(",", ".").strip())
    except (ValueError, TypeError):
        return default


def _to_iso_utc(raw: Any) -> str:
    """Convert unix ms/s timestamp or ISO string into canonical UTC ISO-8601 string."""
    if raw is None or raw == "":
        return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    if isinstance(raw, (int, float)):
        ts = float(raw)
        if ts > 1e12:
            ts /= 1000.0
        return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    s = str(raw).strip()
    if s.isdigit():
        ts = float(s)
        if ts > 1e12:
            ts /= 1000.0
        return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    except ValueError:
        return s


def _parse_iso_epoch(iso_str: str) -> float:
    try:
        dt = datetime.fromisoformat(str(iso_str).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        return 0.0


def _make_api_tx_id(exchange_id: str, remote_id: str, suffix: str = "") -> str:
    raw = f"{exchange_id}:{remote_id}:{suffix}"
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]
    return f"api_{exchange_id}_{digest}"


def _mask_secret(value: str) -> str:
    clean = (value or "").strip()
    if not clean:
        return ""
    if len(clean) <= 8:
        return "*" * len(clean)
    return f"{clean[:4]}…{clean[-4:]}"


def _convert_to_eur(amount: float, currency: str, fx_rates: Dict[str, float]) -> float:
    cur = (currency or "EUR").strip().upper()
    if cur in ("EUR", "EURC", "EURCV"):
        return abs(amount)
    if cur in STABLECOINS_USD or cur == "USD":
        usd_per_eur = fx_rates.get("USD", 1.08) or 1.08
        return abs(amount) / usd_per_eur
    rate = fx_rates.get(cur)
    if rate and rate > 0:
        return abs(amount) / rate
    return 0.0


def _exchange_family(exchange_name: str) -> str:
    lower = (exchange_name or "").strip().lower()
    for prefix in ("coinbase", "bitvavo", "bitpanda", "binance", "anycoin", "bison", "ledger live"):
        if lower.startswith(prefix):
            return prefix
    return lower


EXCHANGE_METADATA: List[Dict[str, Any]] = [
    {
        "id": "bitvavo",
        "name": "Bitvavo",
        "exchangeLabel": "Bitvavo",
        "apiAvailable": True,
        "isFree": True,
        "authType": "hmac_key_secret",
        "fields": [
            {"key": "apiKey", "label": "API-Key", "placeholder": "64-stelliger Bitvavo API-Key", "secret": False},
            {"key": "apiSecret", "label": "API-Secret", "placeholder": "Bitvavo API-Secret", "secret": True},
        ],
        "docsUrl": "https://account.bitvavo.com/user/api",
        "readonlyHint": "Bei Bitvavo unter Einstellungen → API einen neuen Key NUR mit der Berechtigung „Daten anzeigen (View)“ erstellen. „Handeln“ und „Auszahlen“ deaktiviert lassen.",
    },
    {
        "id": "bitpanda",
        "name": "Bitpanda",
        "exchangeLabel": "Bitpanda",
        "apiAvailable": True,
        "isFree": True,
        "authType": "api_key_only",
        "fields": [
            {"key": "apiKey", "label": "Bitpanda API-Key", "placeholder": "X-Api-Key aus Bitpanda Kontoeinstellungen", "secret": True},
        ],
        "docsUrl": "https://web.bitpanda.com/my-account/apikey",
        "readonlyHint": "Bei Bitpanda unter Profil → API-Key einen Key NUR mit den Scopes „Balance“ und „Transaction“ erstellen (kein Trading/Withdraw).",
    },
    {
        "id": "coinbase",
        "name": "Coinbase",
        "exchangeLabel": "Coinbase",
        "apiAvailable": True,
        "isFree": True,
        "authType": "cdp_jwt",
        "fields": [
            {
                "key": "apiKey",
                "label": "CDP API-Key-Name",
                "placeholder": "organizations/.../apiKeys/...",
                "secret": False,
            },
            {
                "key": "apiSecret",
                "label": "ECDSA Private Key (PEM)",
                "placeholder": "-----BEGIN EC PRIVATE KEY-----\\n...\\n-----END EC PRIVATE KEY-----",
                "secret": True,
                "multiline": True,
            },
        ],
        "docsUrl": "https://portal.cdp.coinbase.com/projects/api-keys",
        "readonlyHint": "Im Coinbase Developer Portal einen CDP API-Key mit Signaturalgorithmus „ECDSA (ES256)“ und NUR der Berechtigung „View (Read-Only)“ anlegen.",
    },
    {
        "id": "binance",
        "name": "Binance",
        "exchangeLabel": "Binance",
        "apiAvailable": True,
        "isFree": True,
        "authType": "hmac_key_secret",
        "fields": [
            {"key": "apiKey", "label": "API-Key", "placeholder": "Binance API-Key", "secret": False},
            {"key": "apiSecret", "label": "API-Secret", "placeholder": "Binance Secret Key", "secret": True},
            {
                "key": "extraSymbols",
                "label": "Zusätzliche Coins (optional, kommagetrennt)",
                "placeholder": "z. B. BTC, ETH, SOL, TRUMP (für bereits verkaufte Coins)",
                "secret": False,
            },
        ],
        "docsUrl": "https://www.binance.com/en/my/settings/api-management",
        "readonlyHint": "Bei Binance unter API-Verwaltung einen systemgenerierten Key erstellen und NUR „Lesen aktivieren (Enable Reading)“ zulassen.",
    },
]

CSV_ONLY_EXCHANGES: List[Dict[str, Any]] = [
    {
        "id": "bison",
        "name": "Bison (Börse Stuttgart)",
        "reason": "Bison bietet derzeit keine öffentliche Privatkunden-API an. Weiterhin per CSV-Export importierbar.",
    },
    {
        "id": "anycoin",
        "name": "Anycoin Direct",
        "reason": "Anycoin Direct stellt keine öffentliche Lese-API für die private Bestellhistorie bereit. Weiterhin per CSV-Export importierbar.",
    },
    {
        "id": "ledger",
        "name": "Ledger Live",
        "reason": "Hardware-Wallet ohne zentrale Börsen-API. Weiterhin per Ledger-CSV-Export oder über den Tab „Blockchain Adresse scannen“ nutzbar.",
    },
]


# ---------------------------------------------------------------------------
# Bitvavo API v2 (HMAC-SHA256)
# ---------------------------------------------------------------------------


def sign_bitvavo_request(api_secret: str, timestamp_ms: str, method: str, path_with_query: str, body: str = "") -> str:
    payload = f"{timestamp_ms}{method.upper()}{path_with_query}{body}"
    return hmac.new(api_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


class BitvavoConnector:
    BASE_URL = "https://api.bitvavo.com"

    def __init__(self, api_key: str, api_secret: str, fx_rates: Dict[str, float]):
        self.api_key = api_key.strip()
        self.api_secret = api_secret.strip()
        self.fx_rates = fx_rates
        self._time_offset_ms: Optional[int] = None

    async def _sync_time_offset(self, client: httpx.AsyncClient) -> int:
        if self._time_offset_ms is not None:
            return self._time_offset_ms
        try:
            resp = await client.get(f"{self.BASE_URL}/v2/time", timeout=10.0)
            if resp.status_code < 400:
                server_ms = int(resp.json().get("time", 0))
                if server_ms > 0:
                    self._time_offset_ms = server_ms - int(time.time() * 1000)
                    return self._time_offset_ms
        except Exception as e:
            logger.debug("Bitvavo /v2/time Abruf fehlgeschlagen, nutze lokale Zeit: %s", e)
        self._time_offset_ms = 0
        return 0

    async def _get(self, client: httpx.AsyncClient, path: str, params: Optional[Dict[str, Any]] = None) -> Any:
        query = urllib.parse.urlencode(params) if params else ""
        full_path = f"{path}?{query}" if query else path
        offset_ms = await self._sync_time_offset(client)
        ts_ms = str(int(time.time() * 1000) + offset_ms)
        sig = sign_bitvavo_request(self.api_secret, ts_ms, "GET", full_path, "")
        headers = {
            "Bitvavo-Access-Key": self.api_key,
            "Bitvavo-Access-Timestamp": ts_ms,
            "Bitvavo-Access-Signature": sig,
            "Bitvavo-Access-Window": "60000",
        }
        resp = await client.get(f"{self.BASE_URL}{full_path}", headers=headers, timeout=20.0)
        if resp.status_code >= 400:
            detail = resp.text[:250]
            try:
                err_json = resp.json()
                detail = err_json.get("error", detail)
            except Exception:
                pass
            raise RuntimeError(f"Bitvavo API Fehler (HTTP {resp.status_code}): {detail}")
        return resp.json()

    async def test_connection(self, client: httpx.AsyncClient) -> Dict[str, Any]:
        data = await self._get(client, "/v2/account")
        return {"ok": True, "message": "Bitvavo-Verbindung erfolgreich (Read-Only).", "details": {"fees": data.get("fees")}}

    DEFAULT_FROM_DATE_MS = 1577836800000  # 2020-01-01T00:00:00Z

    async def fetch_transactions(self, client: httpx.AsyncClient, since_ms: Optional[int] = None) -> List[Dict[str, Any]]:
        txs: List[Dict[str, Any]] = []
        page = 1
        max_pages = 100
        from_date = int(since_ms) if (since_ms and since_ms > 0) else self.DEFAULT_FROM_DATE_MS
        while page <= max_pages:
            params: Dict[str, Any] = {"page": page, "maxItems": 100, "fromDate": from_date}
            data = await self._get(client, "/v2/account/history", params=params)
            items = data.get("items", []) if isinstance(data, dict) else (data if isinstance(data, list) else [])
            if not items:
                break
            for item in items:
                mapped = self._map_item(item)
                if mapped:
                    txs.append(mapped)
            total_pages = int(data.get("totalPages", page)) if isinstance(data, dict) else page
            if page >= total_pages or len(items) < 100:
                break
            page += 1
        return txs

    def _map_item(self, item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        raw_type = str(item.get("type") or "").strip().lower()
        remote_id = str(item.get("transactionId") or item.get("id") or "")
        timestamp = _to_iso_utc(item.get("executedAt") or item.get("timestamp"))

        sent_cur = normalize_asset(str(item.get("sentCurrency") or ""))
        sent_amt = abs(_safe_float(item.get("sentAmount")))
        rec_cur = normalize_asset(str(item.get("receivedCurrency") or ""))
        rec_amt = abs(_safe_float(item.get("receivedAmount")))
        price_amt = abs(_safe_float(item.get("priceAmount")))
        price_cur = str(item.get("priceCurrency") or "EUR").strip().upper()
        fee_amt = abs(_safe_float(item.get("feesAmount") if item.get("feesAmount") is not None else item.get("feeAmount")))
        fee_cur = str(item.get("feesCurrency") or item.get("feeCurrency") or "EUR").strip().upper()

        tx_type: Optional[str] = None
        asset = ""
        amount = 0.0
        price_eur = 0.0

        if raw_type in ("buy", "convert_buy"):
            tx_type = "BUY"
            asset = rec_cur
            amount = rec_amt
            if sent_cur in ("EUR", "USD", "GBP", "CHF") and sent_amt > 0:
                price_eur = _convert_to_eur(sent_amt, sent_cur, self.fx_rates)
            elif price_amt > 0 and amount > 0:
                price_eur = _convert_to_eur(price_amt * amount, price_cur, self.fx_rates)
        elif raw_type in ("sell", "convert_sell"):
            tx_type = "SELL"
            asset = sent_cur
            amount = sent_amt
            if rec_cur in ("EUR", "USD", "GBP", "CHF") and rec_amt > 0:
                price_eur = _convert_to_eur(rec_amt, rec_cur, self.fx_rates)
            elif price_amt > 0 and amount > 0:
                price_eur = _convert_to_eur(price_amt * amount, price_cur, self.fx_rates)
        elif raw_type in ("staking", "fixed_staking", "distribution", "rebate", "affiliate"):
            tx_type = "STAKING"
            asset = rec_cur or sent_cur
            amount = rec_amt or sent_amt
            price_eur = 0.0
        elif raw_type in ("deposit", "external_transferred_funds"):
            tx_type = "TRANSFER_IN"
            asset = rec_cur
            amount = rec_amt
        elif raw_type in ("withdrawal",):
            tx_type = "TRANSFER_OUT"
            asset = sent_cur
            amount = sent_amt
        else:
            return None

        if not asset or asset in FIAT_CURRENCIES or amount <= 0:
            return None

        fee_eur = 0.0
        if fee_amt > 0:
            if fee_cur in ("EUR", "USD", "GBP", "CHF"):
                fee_eur = _convert_to_eur(fee_amt, fee_cur, self.fx_rates)
            elif fee_cur == asset and amount > 0 and price_eur > 0:
                fee_eur = fee_amt * (price_eur / amount)

        return {
            "id": _make_api_tx_id("bitvavo", remote_id or f"{timestamp}_{tx_type}_{asset}_{amount}"),
            "timestamp": timestamp,
            "type": tx_type,
            "asset": asset,
            "amount": amount,
            "priceEur": round(price_eur, 6),
            "feeEur": round(fee_eur, 6),
            "exchange": "Bitvavo",
            "notes": f"Bitvavo API ({raw_type})" + (f" | TX: {remote_id}" if remote_id else ""),
        }


# ---------------------------------------------------------------------------
# Bitpanda Public API v1 + Legacy API v1 Fallback (x-api-key)
# ---------------------------------------------------------------------------


class BitpandaConnector:
    PUBLIC_BASE = "https://api.public.bitpanda.com"
    LEGACY_BASE = "https://api.bitpanda.com"

    def __init__(self, api_key: str, fx_rates: Dict[str, float]):
        self.api_key = api_key.strip()
        self.fx_rates = fx_rates

    def _headers(self) -> Dict[str, str]:
        return {"x-api-key": self.api_key, "Accept": "application/json"}

    async def test_connection(self, client: httpx.AsyncClient) -> Dict[str, Any]:
        resp = await client.get(f"{self.PUBLIC_BASE}/v1/portfolio", headers=self._headers(), timeout=20.0)
        if resp.status_code < 400:
            return {"ok": True, "message": "Bitpanda Public API verbunden (Read-Only)."}
        if resp.status_code in (401, 403, 404):
            legacy = await client.get(f"{self.LEGACY_BASE}/v1/wallets", headers=self._headers(), timeout=20.0)
            if legacy.status_code < 400:
                return {"ok": True, "message": "Bitpanda Legacy API verbunden (Read-Only)."}
            raise RuntimeError(f"Bitpanda API Authentifizierung fehlgeschlagen (HTTP {legacy.status_code}).")
        raise RuntimeError(f"Bitpanda API Fehler (HTTP {resp.status_code}): {resp.text[:200]}")

    async def fetch_transactions(self, client: httpx.AsyncClient) -> List[Dict[str, Any]]:
        resp = await client.get(
            f"{self.PUBLIC_BASE}/v1/operations",
            params={"page_size": 100},
            headers=self._headers(),
            timeout=20.0,
        )
        if resp.status_code < 400:
            return await self._fetch_public_operations(client, resp.json())
        if resp.status_code in (401, 403, 404):
            return await self._fetch_legacy(client)
        raise RuntimeError(f"Bitpanda API Fehler (HTTP {resp.status_code}): {resp.text[:200]}")

    async def _resolve_crypto_assets(
        self,
        client: httpx.AsyncClient,
        needed_ids: set,
    ) -> Dict[str, Dict[str, Any]]:
        """Resolve Bitpanda Public API asset UUIDs to symbol & type via /v1/assets?group=coin|token."""
        resolved: Dict[str, Dict[str, Any]] = {}
        if not needed_ids:
            return resolved
        for group in ("coin", "token"):
            if needed_ids.issubset(resolved.keys()):
                break
            cursor: Optional[str] = None
            for _ in range(30):
                params: Dict[str, Any] = {"page_size": 100, "group": group}
                if cursor:
                    params["cursor"] = cursor
                resp = await client.get(
                    f"{self.PUBLIC_BASE}/v1/assets",
                    params=params,
                    headers=self._headers(),
                    timeout=20.0,
                )
                if resp.status_code >= 400:
                    break
                payload = resp.json()
                for a in payload.get("data", []):
                    aid = a.get("id")
                    if aid:
                        resolved[aid] = a
                if needed_ids.issubset(resolved.keys()):
                    break
                next_c = payload.get("next_cursor")
                if not payload.get("has_next_page") or not next_c:
                    break
                cursor = next_c
        return resolved

    async def _fetch_public_operations(self, client: httpx.AsyncClient, first_page: Dict[str, Any]) -> List[Dict[str, Any]]:
        all_ops: List[Dict[str, Any]] = []
        data = first_page
        pages = 0
        while pages < 50:
            pages += 1
            items = data.get("data", []) if isinstance(data, dict) else []
            all_ops.extend(items)
            next_cursor = (
                data.get("next_cursor")
                or ((data.get("meta") or {}).get("next_cursor") if isinstance(data.get("meta"), dict) else None)
            ) if isinstance(data, dict) else None
            has_next = data.get("has_next_page", True) if isinstance(data, dict) else False
            if not next_cursor or not has_next:
                break
            resp = await client.get(
                f"{self.PUBLIC_BASE}/v1/operations",
                params={"page_size": 100, "cursor": next_cursor},
                headers=self._headers(),
                timeout=20.0,
            )
            if resp.status_code >= 400:
                break
            data = resp.json()

        # Collect all asset UUIDs from nested Public API v1 transactions
        needed_ids = set()
        for op in all_ops:
            for leg in op.get("transactions") or []:
                aid = leg.get("asset_id") or (leg.get("asset_amount") or {}).get("asset_id")
                if aid:
                    needed_ids.add(aid)

        asset_map = await self._resolve_crypto_assets(client, needed_ids)

        txs: List[Dict[str, Any]] = []
        for op in all_ops:
            if isinstance(op.get("transactions"), list):
                txs.extend(self._map_public_v1_operation(op, asset_map))
            else:
                mapped = self._map_public_op(op)
                if mapped:
                    txs.append(mapped)
        return txs

    def _map_public_v1_operation(
        self,
        op: Dict[str, Any],
        asset_map: Dict[str, Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        op_id = str(op.get("operation_id") or "")
        op_type = str(op.get("operation_type") or "").strip().lower()
        legs = op.get("transactions") or []

        # Skip internal staking moves and margin/leverage operations (spot portfolio parity with CSV parser)
        if op_type in ("stake", "unstake") or op_type.startswith("margin_trading"):
            return []

        results: List[Dict[str, Any]] = []

        # Trade-like operations: group legs by trade_id (buy, sell, savings_plan, swap)
        if op_type in ("buy", "sell", "savings_plan", "swap", "trade"):
            by_trade: Dict[str, List[Dict[str, Any]]] = {}
            for leg in legs:
                if str(leg.get("wallet_type") or "").upper() in ("MARGIN", "MARGIN_CREDIT"):
                    continue
                tid = str((leg.get("trade") or {}).get("trade_id") or op_id)
                by_trade.setdefault(tid, []).append(leg)

            for tid, trade_legs in by_trade.items():
                crypto_leg = None
                fiat_leg = None
                for leg in trade_legs:
                    if leg.get("asset_id"):
                        crypto_leg = leg
                    elif leg.get("currency_id"):
                        fiat_leg = leg
                if not crypto_leg:
                    continue

                aid = crypto_leg.get("asset_id")
                a_meta = asset_map.get(aid)
                if not a_meta or str(a_meta.get("type") or "").lower() != "cryptocoin":
                    continue
                symbol = normalize_asset(str(a_meta.get("symbol") or ""))
                if not symbol or symbol in FIAT_CURRENCIES:
                    continue

                amount = abs(_safe_float((crypto_leg.get("asset_amount") or {}).get("value")))
                if amount <= 0:
                    continue

                leg_tx_type = str(crypto_leg.get("transaction_type") or "").lower()
                flow = str(crypto_leg.get("flow") or "").upper()
                if leg_tx_type == "buy" or (not leg_tx_type and flow == "INCOMING"):
                    tx_type = "BUY"
                elif leg_tx_type == "sell" or (not leg_tx_type and flow == "OUTGOING"):
                    tx_type = "SELL"
                else:
                    continue

                trade_info = crypto_leg.get("trade") or (fiat_leg.get("trade") if fiat_leg else {}) or {}
                to_eur = _safe_float(trade_info.get("to_eur_rate"), 1.0) or 1.0
                fiat_val = abs(_safe_float((fiat_leg.get("asset_amount") or {}).get("value"))) if fiat_leg else 0.0
                if fiat_val <= 0:
                    rate = abs(_safe_float(trade_info.get("rate_with_fee") or trade_info.get("rate")))
                    fiat_val = amount * rate
                price_eur = fiat_val * to_eur
                fee_eur = abs(_safe_float((trade_info.get("fee") or {}).get("value"))) * to_eur
                ts = _to_iso_utc(crypto_leg.get("credited_at") or crypto_leg.get("created_at"))
                leg_id = str(crypto_leg.get("transaction_id") or tid)

                results.append({
                    "id": _make_api_tx_id("bitpanda", leg_id),
                    "timestamp": ts,
                    "type": tx_type,
                    "asset": symbol,
                    "amount": amount,
                    "priceEur": round(price_eur, 6),
                    "feeEur": round(fee_eur, 6),
                    "exchange": "Bitpanda",
                    "notes": f"Bitpanda API ({op_type}) | TX: {leg_id}",
                })
            return results

        # Single-leg operations: reward, giveaway, deposit, withdrawal
        for leg in legs:
            aid = leg.get("asset_id")
            if not aid:
                continue  # pure fiat currency_id leg
            a_meta = asset_map.get(aid)
            if not a_meta or str(a_meta.get("type") or "").lower() != "cryptocoin":
                continue
            symbol = normalize_asset(str(a_meta.get("symbol") or ""))
            if not symbol or symbol in FIAT_CURRENCIES:
                continue
            amount = abs(_safe_float((leg.get("asset_amount") or {}).get("value")))
            if amount <= 0:
                continue
            flow = str(leg.get("flow") or "").upper()
            if op_type == "reward":
                tx_type = "STAKING"
            elif op_type == "giveaway":
                tx_type = "AIRDROP"
            elif op_type == "deposit" or (op_type == "transfer" and flow == "INCOMING"):
                tx_type = "TRANSFER_IN"
            elif op_type == "withdrawal" or (op_type == "transfer" and flow == "OUTGOING"):
                tx_type = "TRANSFER_OUT"
            else:
                continue

            ts = _to_iso_utc(leg.get("credited_at") or leg.get("created_at"))
            leg_id = str(leg.get("transaction_id") or op_id)
            results.append({
                "id": _make_api_tx_id("bitpanda", leg_id),
                "timestamp": ts,
                "type": tx_type,
                "asset": symbol,
                "amount": amount,
                "priceEur": 0.0,
                "feeEur": 0.0,
                "exchange": "Bitpanda",
                "notes": f"Bitpanda API ({op_type}) | TX: {leg_id}",
            })
        return results

    def _map_public_op(self, item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        attrs = item.get("attributes") if isinstance(item.get("attributes"), dict) else item
        remote_id = str(item.get("id") or attrs.get("id") or "")
        asset_class = str(attrs.get("asset_class") or attrs.get("assetClass") or "").lower()
        if asset_class and asset_class not in ("cryptocurrency", "crypto"):
            return None

        raw_type = str(attrs.get("type") or attrs.get("operation_type") or "").lower()
        asset = normalize_asset(str(attrs.get("asset_symbol") or attrs.get("cryptocoin_symbol") or attrs.get("asset") or ""))
        if not asset or asset in FIAT_CURRENCIES:
            return None

        amount = abs(_safe_float(attrs.get("amount_asset") or attrs.get("amount_cryptocoin") or attrs.get("amount")))
        if amount <= 0:
            return None

        fiat_amt = abs(_safe_float(attrs.get("amount_fiat") or attrs.get("amount_eur")))
        fiat_cur = str(attrs.get("fiat_symbol") or attrs.get("fiat") or "EUR").upper()
        price_eur = _convert_to_eur(fiat_amt, fiat_cur, self.fx_rates) if fiat_amt > 0 else 0.0
        fee_eur = abs(_safe_float(attrs.get("fee_fiat") or attrs.get("fee")))

        time_val = attrs.get("time") or attrs.get("created_at") or attrs.get("timestamp")
        if isinstance(time_val, dict):
            time_val = time_val.get("date_iso8601") or time_val.get("unix")
        timestamp = _to_iso_utc(time_val)

        if "buy" in raw_type:
            tx_type = "BUY"
        elif "sell" in raw_type:
            tx_type = "SELL"
        elif "stak" in raw_type or "reward" in raw_type:
            tx_type = "STAKING"
        elif "deposit" in raw_type:
            tx_type = "TRANSFER_IN"
        elif "withdraw" in raw_type:
            tx_type = "TRANSFER_OUT"
        else:
            return None

        return {
            "id": _make_api_tx_id("bitpanda", remote_id or f"{timestamp}_{tx_type}_{asset}_{amount}"),
            "timestamp": timestamp,
            "type": tx_type,
            "asset": asset,
            "amount": amount,
            "priceEur": round(price_eur, 6),
            "feeEur": round(fee_eur, 6),
            "exchange": "Bitpanda",
            "notes": f"Bitpanda API ({raw_type})" + (f" | TX: {remote_id}" if remote_id else ""),
        }

    async def _fetch_legacy(self, client: httpx.AsyncClient) -> List[Dict[str, Any]]:
        txs: List[Dict[str, Any]] = []
        for endpoint in ("/v1/trades", "/v1/wallets/transactions"):
            cursor: Optional[str] = None
            for _ in range(30):
                params: Dict[str, Any] = {"page_size": 100}
                if cursor:
                    params["cursor"] = cursor
                resp = await client.get(
                    f"{self.LEGACY_BASE}{endpoint}",
                    params=params,
                    headers=self._headers(),
                    timeout=20.0,
                )
                if resp.status_code >= 400:
                    raise RuntimeError(f"Bitpanda Legacy API Fehler bei {endpoint} (HTTP {resp.status_code}).")
                payload = resp.json()
                for item in payload.get("data", []):
                    mapped = self._map_public_op(item)
                    if mapped:
                        txs.append(mapped)
                cursor = (payload.get("meta") or {}).get("next_cursor")
                if not cursor:
                    break
        return txs


# ---------------------------------------------------------------------------
# Coinbase v2 Accounts & Transactions API (CDP ECDSA ES256 JWT)
# ---------------------------------------------------------------------------


def build_coinbase_cdp_jwt(
    api_key_name: str,
    private_key_pem: str,
    method: str,
    request_path: str,
    now_epoch: Optional[int] = None,
) -> str:
    import jwt
    from cryptography.hazmat.primitives import serialization

    pem_clean = private_key_pem.strip().replace("\\n", "\n")
    private_key = serialization.load_pem_private_key(pem_clean.encode("utf-8"), password=None)
    now = int(now_epoch) if now_epoch is not None else int(time.time())
    path_only = request_path.split("?", 1)[0]
    uri = f"{method.upper()} api.coinbase.com{path_only}"
    payload = {
        "sub": api_key_name.strip(),
        "iss": "cdp",
        "nbf": now,
        "exp": now + 120,
        "uri": uri,
    }
    headers = {
        "kid": api_key_name.strip(),
        "nonce": secrets.token_hex(16),
    }
    token = jwt.encode(payload, private_key, algorithm="ES256", headers=headers)
    return token if isinstance(token, str) else token.decode("utf-8")


class CoinbaseConnector:
    BASE_URL = "https://api.coinbase.com"

    def __init__(self, api_key: str, api_secret: str, fx_rates: Dict[str, float]):
        self.api_key = api_key.strip()
        self.api_secret = api_secret.strip()
        self.fx_rates = fx_rates
        self._time_offset_s: Optional[int] = None

    async def _sync_time_offset(self, client: httpx.AsyncClient) -> int:
        if self._time_offset_s is not None:
            return self._time_offset_s
        try:
            resp = await client.get(f"{self.BASE_URL}/v2/time", timeout=10.0)
            if resp.status_code < 400:
                server_s = int((resp.json().get("data") or {}).get("epoch", 0))
                if server_s > 0:
                    self._time_offset_s = server_s - int(time.time())
                    return self._time_offset_s
        except Exception as e:
            logger.debug("Coinbase /v2/time Abruf fehlgeschlagen, nutze lokale Zeit: %s", e)
        self._time_offset_s = 0
        return 0

    async def _get(self, client: httpx.AsyncClient, path_with_query: str) -> Dict[str, Any]:
        offset_s = await self._sync_time_offset(client)
        token = build_coinbase_cdp_jwt(
            self.api_key, self.api_secret, "GET", path_with_query, now_epoch=int(time.time()) + offset_s
        )
        headers = {
            "Authorization": f"Bearer {token}",
            "CB-VERSION": "2024-01-01",
            "Accept": "application/json",
        }
        resp = await client.get(f"{self.BASE_URL}{path_with_query}", headers=headers, timeout=20.0)
        if resp.status_code >= 400:
            detail = resp.text[:250]
            try:
                errs = resp.json().get("errors")
                if errs:
                    detail = errs[0].get("message", detail)
            except Exception:
                pass
            raise RuntimeError(f"Coinbase API Fehler (HTTP {resp.status_code}): {detail}")
        return resp.json()

    async def test_connection(self, client: httpx.AsyncClient) -> Dict[str, Any]:
        data = await self._get(client, "/v2/accounts?limit=5")
        count = len(data.get("data", []))
        return {"ok": True, "message": f"Coinbase CDP-Verbindung erfolgreich ({count} Konten geprüft, Read-Only)."}

    async def fetch_transactions(self, client: httpx.AsyncClient) -> List[Dict[str, Any]]:
        accounts: List[Dict[str, Any]] = []
        next_uri: Optional[str] = "/v2/accounts?limit=100"
        pages = 0
        while next_uri and pages < 20:
            pages += 1
            data = await self._get(client, next_uri)
            accounts.extend(data.get("data", []))
            next_uri = (data.get("pagination") or {}).get("next_uri")

        txs: List[Dict[str, Any]] = []
        for acc in accounts:
            cur_code = normalize_asset(str((acc.get("currency") or {}).get("code") or ""))
            if not cur_code or cur_code in FIAT_CURRENCIES:
                continue
            acc_id = acc.get("id")
            if not acc_id:
                continue
            tx_uri: Optional[str] = f"/v2/accounts/{acc_id}/transactions?limit=100"
            tx_pages = 0
            while tx_uri and tx_pages < 50:
                tx_pages += 1
                page_data = await self._get(client, tx_uri)
                for item in page_data.get("data", []):
                    mapped = self._map_tx(item, cur_code)
                    if mapped:
                        txs.append(mapped)
                tx_uri = (page_data.get("pagination") or {}).get("next_uri")
        return txs

    def _map_tx(self, item: Dict[str, Any], fallback_asset: str) -> Optional[Dict[str, Any]]:
        status = str(item.get("status") or "").lower()
        if status and status not in ("completed", "confirmed"):
            return None

        raw_type = str(item.get("type") or "").lower()
        if raw_type in ("vault_withdrawal", "staking_transfer", "unstaking_transfer", "pro_deposit", "pro_withdrawal"):
            return None

        amt_obj = item.get("amount") or {}
        raw_amount = _safe_float(amt_obj.get("amount"))
        if raw_amount == 0:
            return None
        asset = normalize_asset(str(amt_obj.get("currency") or fallback_asset))
        if not asset or asset in FIAT_CURRENCIES:
            return None

        native_obj = item.get("native_amount") or {}
        native_amt = abs(_safe_float(native_obj.get("amount")))
        native_cur = str(native_obj.get("currency") or "EUR").upper()
        price_eur = _convert_to_eur(native_amt, native_cur, self.fx_rates) if native_amt > 0 else 0.0

        details = item.get("details") or {}
        title = str(details.get("title") or "")
        subtitle = str(details.get("subtitle") or "")
        desc = str(item.get("description") or "")
        combined_notes = " | ".join(p for p in (title, subtitle, desc) if p)
        lower_notes = combined_notes.lower()

        if any(k in lower_notes for k in ("vault", "tresor", "staked", "unstaked")) and raw_type in ("send", "receive", "transfer"):
            return None

        if raw_type == "buy":
            tx_type = "BUY"
        elif raw_type in ("sell", "cardspend"):
            tx_type = "SELL"
        elif raw_type in ("trade", "advanced_trade_fill", "convert"):
            tx_type = "SELL" if raw_amount < 0 else "BUY"
        elif raw_type in ("staking_reward", "inflation_reward", "interest", "learning_reward"):
            tx_type = "STAKING"
        elif raw_type in ("send", "receive", "transfer", "exchange_deposit", "exchange_withdrawal"):
            tx_type = "TRANSFER_OUT" if raw_amount < 0 else "TRANSFER_IN"
        else:
            tx_type = "SELL" if raw_amount < 0 else "BUY"

        remote_id = str(item.get("id") or "")
        timestamp = _to_iso_utc(item.get("created_at"))
        return {
            "id": _make_api_tx_id("coinbase", remote_id or f"{timestamp}_{tx_type}_{asset}_{abs(raw_amount)}"),
            "timestamp": timestamp,
            "type": tx_type,
            "asset": asset,
            "amount": abs(raw_amount),
            "priceEur": round(price_eur, 6),
            "feeEur": 0.0,
            "exchange": "Coinbase",
            "notes": f"Coinbase API ({raw_type})" + (f" | {combined_notes}" if combined_notes else ""),
        }


# ---------------------------------------------------------------------------
# Binance Spot & Capital API v3 (HMAC-SHA256)
# ---------------------------------------------------------------------------


def sign_binance_query(api_secret: str, query_string: str) -> str:
    return hmac.new(api_secret.encode("utf-8"), query_string.encode("utf-8"), hashlib.sha256).hexdigest()


class BinanceConnector:
    BASE_URL = "https://api.binance.com"

    def __init__(self, api_key: str, api_secret: str, fx_rates: Dict[str, float], extra_symbols: str = ""):
        self.api_key = api_key.strip()
        self.api_secret = api_secret.strip()
        self.fx_rates = fx_rates
        self.extra_symbols = [
            normalize_asset(s) for s in (extra_symbols or "").split(",") if s.strip()
        ]
        self._time_offset_ms: Optional[int] = None

    async def _sync_time_offset(self, client: httpx.AsyncClient) -> int:
        if self._time_offset_ms is not None:
            return self._time_offset_ms
        try:
            resp = await client.get(f"{self.BASE_URL}/api/v3/time", timeout=10.0)
            if resp.status_code < 400:
                server_ms = int(resp.json().get("serverTime", 0))
                if server_ms > 0:
                    self._time_offset_ms = server_ms - int(time.time() * 1000)
                    return self._time_offset_ms
        except Exception as e:
            logger.debug("Binance /api/v3/time Abruf fehlgeschlagen, nutze lokale Zeit: %s", e)
        self._time_offset_ms = 0
        return 0

    async def _get_signed(self, client: httpx.AsyncClient, path: str, params: Optional[Dict[str, Any]] = None) -> Any:
        q = dict(params or {})
        offset_ms = await self._sync_time_offset(client)
        q["timestamp"] = int(time.time() * 1000) + offset_ms
        q["recvWindow"] = 30000
        query_string = urllib.parse.urlencode(q, doseq=True)
        signature = sign_binance_query(self.api_secret, query_string)
        url = f"{self.BASE_URL}{path}?{query_string}&signature={signature}"
        headers = {"X-MBX-APIKEY": self.api_key}
        resp = await client.get(url, headers=headers, timeout=20.0)
        if resp.status_code >= 400:
            detail = resp.text[:250]
            code = None
            try:
                err_json = resp.json()
                detail = err_json.get("msg", detail)
                code = err_json.get("code")
            except Exception:
                pass
            raise RuntimeError(f"Binance API Fehler (HTTP {resp.status_code}, Code {code}): {detail}")
        return resp.json()

    async def test_connection(self, client: httpx.AsyncClient) -> Dict[str, Any]:
        data = await self._get_signed(client, "/api/v3/account")
        non_zero = sum(
            1 for b in data.get("balances", [])
            if (_safe_float(b.get("free")) + _safe_float(b.get("locked"))) > 0
        )
        return {"ok": True, "message": f"Binance-Verbindung erfolgreich ({non_zero} aktive Assets, Read-Only)."}

    async def fetch_transactions(self, client: httpx.AsyncClient, known_assets: Optional[List[str]] = None) -> List[Dict[str, Any]]:
        txs: List[Dict[str, Any]] = []
        assets_to_check = set(self.extra_symbols)
        if known_assets:
            for a in known_assets:
                na = normalize_asset(a)
                if na and na not in FIAT_CURRENCIES:
                    assets_to_check.add(na)

        # 1. Account balances -> discover held assets
        acc = await self._get_signed(client, "/api/v3/account")
        for b in acc.get("balances", []):
            coin = normalize_asset(str(b.get("asset") or ""))
            if coin and coin not in FIAT_CURRENCIES and (_safe_float(b.get("free")) + _safe_float(b.get("locked"))) > 0:
                assets_to_check.add(coin)

        # 2. Crypto Deposits
        try:
            deposits = await self._get_signed(client, "/sapi/v1/capital/deposit/hisrec", {"limit": 1000})
            for d in deposits if isinstance(deposits, list) else []:
                if int(d.get("status", 1)) != 1:
                    continue
                coin = normalize_asset(str(d.get("coin") or ""))
                amt = abs(_safe_float(d.get("amount")))
                if not coin or coin in FIAT_CURRENCIES or amt <= 0:
                    continue
                assets_to_check.add(coin)
                remote_id = str(d.get("id") or d.get("txId") or "")
                txs.append({
                    "id": _make_api_tx_id("binance", f"dep_{remote_id}_{d.get('insertTime')}"),
                    "timestamp": _to_iso_utc(d.get("insertTime")),
                    "type": "TRANSFER_IN",
                    "asset": coin,
                    "amount": amt,
                    "priceEur": 0.0,
                    "feeEur": 0.0,
                    "exchange": "Binance",
                    "notes": f"Binance API Deposit | TX: {d.get('txId', '')}",
                })
        except Exception as e:
            logger.warning("Binance Deposit-Abruf übersprungen: %s", e)

        # 3. Crypto Withdrawals
        try:
            withdrawals = await self._get_signed(client, "/sapi/v1/capital/withdraw/history", {"limit": 1000})
            for w in withdrawals if isinstance(withdrawals, list) else []:
                if int(w.get("status", 6)) != 6:
                    continue
                coin = normalize_asset(str(w.get("coin") or ""))
                amt = abs(_safe_float(w.get("amount")))
                if not coin or coin in FIAT_CURRENCIES or amt <= 0:
                    continue
                assets_to_check.add(coin)
                remote_id = str(w.get("id") or w.get("txId") or "")
                txs.append({
                    "id": _make_api_tx_id("binance", f"wd_{remote_id}_{w.get('applyTime')}"),
                    "timestamp": _to_iso_utc(w.get("applyTime")),
                    "type": "TRANSFER_OUT",
                    "asset": coin,
                    "amount": amt,
                    "priceEur": 0.0,
                    "feeEur": 0.0,
                    "exchange": "Binance",
                    "notes": f"Binance API Withdrawal | TX: {w.get('txId', '')}",
                })
        except Exception as e:
            logger.warning("Binance Withdrawal-Abruf übersprungen: %s", e)

        # 4. Binance Convert (Swaps in last 30 days per window, up to 3 windows = 90 days)
        try:
            now_ms = int(time.time() * 1000)
            window_ms = 29 * 24 * 3600 * 1000
            for idx in range(3):
                end_ms = now_ms - idx * window_ms
                start_ms = end_ms - window_ms
                conv = await self._get_signed(
                    client,
                    "/sapi/v1/convert/tradeFlow",
                    {"startTime": start_ms, "endTime": end_ms, "limit": 1000},
                )
                for item in (conv.get("list", []) if isinstance(conv, dict) else []):
                    if str(item.get("orderStatus") or "").upper() != "SUCCESS":
                        continue
                    from_asset = normalize_asset(str(item.get("fromAsset") or ""))
                    to_asset = normalize_asset(str(item.get("toAsset") or ""))
                    from_amt = abs(_safe_float(item.get("fromAmount")))
                    to_amt = abs(_safe_float(item.get("toAmount")))
                    ts = _to_iso_utc(item.get("createTime"))
                    oid = str(item.get("orderId") or item.get("quoteId") or ts)

                    eur_val = 0.0
                    if from_asset in FIAT_CURRENCIES or from_asset in STABLECOINS_USD:
                        eur_val = _convert_to_eur(from_amt, from_asset, self.fx_rates)
                    elif to_asset in FIAT_CURRENCIES or to_asset in STABLECOINS_USD:
                        eur_val = _convert_to_eur(to_amt, to_asset, self.fx_rates)

                    if from_asset and from_asset not in FIAT_CURRENCIES and from_amt > 0:
                        txs.append({
                            "id": _make_api_tx_id("binance", f"conv_{oid}", "sell"),
                            "timestamp": ts,
                            "type": "SELL",
                            "asset": from_asset,
                            "amount": from_amt,
                            "priceEur": round(eur_val, 6),
                            "feeEur": 0.0,
                            "exchange": "Binance",
                            "notes": f"Binance API Convert → {to_asset}",
                        })
                    if to_asset and to_asset not in FIAT_CURRENCIES and to_amt > 0:
                        txs.append({
                            "id": _make_api_tx_id("binance", f"conv_{oid}", "buy"),
                            "timestamp": ts,
                            "type": "BUY",
                            "asset": to_asset,
                            "amount": to_amt,
                            "priceEur": round(eur_val, 6),
                            "feeEur": 0.0,
                            "exchange": "Binance",
                            "notes": f"Binance API Convert ← {from_asset}",
                        })
        except Exception as e:
            logger.debug("Binance Convert-Abruf übersprungen: %s", e)

        # 5. Spot Trades per discovered asset against EUR, USDC, USDT
        for coin in sorted(assets_to_check):
            if coin in STABLECOINS_USD or coin in FIAT_CURRENCIES:
                continue
            for quote in ("EUR", "USDC", "USDT"):
                symbol = f"{coin}{quote}"
                try:
                    trades = await self._get_signed(client, "/api/v3/myTrades", {"symbol": symbol, "limit": 1000})
                except RuntimeError as e:
                    if "-1121" in str(e):
                        continue
                    logger.debug("Binance myTrades %s übersprungen: %s", symbol, e)
                    continue
                for tr in trades if isinstance(trades, list) else []:
                    qty = abs(_safe_float(tr.get("qty")))
                    quote_qty = abs(_safe_float(tr.get("quoteQty")))
                    if qty <= 0:
                        continue
                    is_buyer = bool(tr.get("isBuyer"))
                    tx_type = "BUY" if is_buyer else "SELL"
                    price_eur = _convert_to_eur(quote_qty, quote, self.fx_rates)
                    comm = abs(_safe_float(tr.get("commission")))
                    comm_asset = normalize_asset(str(tr.get("commissionAsset") or ""))
                    fee_eur = 0.0
                    if comm > 0:
                        if comm_asset in ("EUR", "USD", "GBP", "CHF") or comm_asset in STABLECOINS_USD:
                            fee_eur = _convert_to_eur(comm, comm_asset, self.fx_rates)
                        elif comm_asset == coin and price_eur > 0:
                            fee_eur = comm * (price_eur / qty)
                    remote_id = str(tr.get("id") or "")
                    txs.append({
                        "id": _make_api_tx_id("binance", f"trade_{symbol}_{remote_id}"),
                        "timestamp": _to_iso_utc(tr.get("time")),
                        "type": tx_type,
                        "asset": coin,
                        "amount": qty,
                        "priceEur": round(price_eur, 6),
                        "feeEur": round(fee_eur, 6),
                        "exchange": "Binance",
                        "notes": f"Binance API Spot ({symbol})",
                    })

        return txs


# ---------------------------------------------------------------------------
# Unified Sync Service (Config Storage + Deduplication)
# ---------------------------------------------------------------------------


class ExchangeSyncService:
    """Manages local read-only exchange API credentials and deduplicated transaction sync."""

    def __init__(self, storage: StorageManager, price_tracker: PriceTracker):
        self.storage = storage
        self.price_tracker = price_tracker

    def _load_configs(self) -> Dict[str, Dict[str, Any]]:
        raw = self.storage.get_setting(SETTINGS_KEY, {})
        return raw if isinstance(raw, dict) else {}

    def _save_configs(self, configs: Dict[str, Dict[str, Any]]) -> None:
        self.storage.set_setting(SETTINGS_KEY, configs)

    def list_exchanges(self) -> Dict[str, Any]:
        configs = self._load_configs()
        items = []
        for meta in EXCHANGE_METADATA:
            ex_id = meta["id"]
            cfg = configs.get(ex_id) or {}
            has_key = bool((cfg.get("apiKey") or "").strip())
            needs_secret = meta["authType"] in ("hmac_key_secret", "cdp_jwt")
            has_secret = bool((cfg.get("apiSecret") or "").strip()) if needs_secret else True
            configured = has_key and has_secret
            items.append({
                **meta,
                "configured": configured,
                "apiKeyMasked": _mask_secret(cfg.get("apiKey", "")),
                "hasSecret": bool((cfg.get("apiSecret") or "").strip()),
                "extraSymbols": cfg.get("extraSymbols", ""),
                "lastSyncAt": cfg.get("lastSyncAt"),
                "lastSyncAdded": cfg.get("lastSyncAdded"),
                "lastSyncTotal": cfg.get("lastSyncTotal"),
                "lastError": cfg.get("lastError"),
            })
        return {"exchanges": items, "csvOnlyExchanges": CSV_ONLY_EXCHANGES}

    def save_config(self, exchange_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        valid_ids = {m["id"] for m in EXCHANGE_METADATA}
        if exchange_id not in valid_ids:
            raise ValueError(f"Unbekannte Börse: {exchange_id}")
        configs = self._load_configs()
        existing = dict(configs.get(exchange_id) or {})

        api_key = payload.get("apiKey")
        if api_key is not None and str(api_key).strip():
            existing["apiKey"] = str(api_key).strip()

        api_secret = payload.get("apiSecret")
        if api_secret is not None and str(api_secret).strip():
            existing["apiSecret"] = str(api_secret).strip()

        if "extraSymbols" in payload and payload.get("extraSymbols") is not None:
            existing["extraSymbols"] = str(payload.get("extraSymbols")).strip()

        existing["lastError"] = None
        configs[exchange_id] = existing
        self._save_configs(configs)
        logger.info("API-Konfiguration lokal gespeichert für %s.", exchange_id)
        return {"status": "saved", "exchange": exchange_id}

    def delete_config(self, exchange_id: str) -> Dict[str, Any]:
        configs = self._load_configs()
        if exchange_id in configs:
            del configs[exchange_id]
            self._save_configs(configs)
            logger.info("API-Konfiguration entfernt für %s.", exchange_id)
        return {"status": "deleted", "exchange": exchange_id}

    def _build_connector(self, exchange_id: str) -> Any:
        configs = self._load_configs()
        cfg = configs.get(exchange_id) or {}
        api_key = (cfg.get("apiKey") or "").strip()
        api_secret = (cfg.get("apiSecret") or "").strip()
        fx = dict(self.price_tracker.fx_rates or {"EUR": 1.0, "USD": 1.08, "CHF": 0.94, "GBP": 0.85})

        if exchange_id == "bitvavo":
            if not api_key or not api_secret:
                raise ValueError("Bitvavo API-Key und API-Secret sind erforderlich.")
            return BitvavoConnector(api_key, api_secret, fx)
        if exchange_id == "bitpanda":
            if not api_key:
                raise ValueError("Bitpanda API-Key ist erforderlich.")
            return BitpandaConnector(api_key, fx)
        if exchange_id == "coinbase":
            if not api_key or not api_secret:
                raise ValueError("Coinbase CDP API-Key-Name und ECDSA Private Key sind erforderlich.")
            return CoinbaseConnector(api_key, api_secret, fx)
        if exchange_id == "binance":
            if not api_key or not api_secret:
                raise ValueError("Binance API-Key und API-Secret sind erforderlich.")
            return BinanceConnector(api_key, api_secret, fx, extra_symbols=cfg.get("extraSymbols", ""))
        raise ValueError(f"Unbekannte Börse: {exchange_id}")

    async def test_connection(self, exchange_id: str, client: Optional[httpx.AsyncClient] = None) -> Dict[str, Any]:
        connector = self._build_connector(exchange_id)
        if client is not None:
            return await connector.test_connection(client)
        async with httpx.AsyncClient() as own_client:
            return await connector.test_connection(own_client)

    @staticmethod
    def deduplicate_against_existing(
        incoming: List[Dict[str, Any]],
        existing: List[Dict[str, Any]],
    ) -> Tuple[List[Dict[str, Any]], int]:
        """Filter incoming API transactions so neither exact IDs nor matching CSV rows are duplicated."""
        existing_ids = {tx["id"] for tx in existing}
        existing_buckets: Dict[Tuple[str, str, str, str], List[float]] = {}
        for tx in existing:
            key = (
                _exchange_family(tx.get("exchange", "")),
                str(tx.get("type", "")).upper(),
                normalize_asset(str(tx.get("asset", ""))),
                f"{abs(_safe_float(tx.get('amount'))):.8f}",
            )
            existing_buckets.setdefault(key, []).append(_parse_iso_epoch(tx.get("timestamp", "")))

        to_save: List[Dict[str, Any]] = []
        skipped = 0
        matched_indices: Dict[Tuple[str, str, str, str], set] = {}

        for tx in incoming:
            if tx["id"] in existing_ids:
                skipped += 1
                continue

            key = (
                _exchange_family(tx.get("exchange", "")),
                str(tx.get("type", "")).upper(),
                normalize_asset(str(tx.get("asset", ""))),
                f"{abs(_safe_float(tx.get('amount'))):.8f}",
            )
            inc_epoch = _parse_iso_epoch(tx.get("timestamp", ""))
            candidates = existing_buckets.get(key, [])
            used = matched_indices.setdefault(key, set())
            found_dup = False
            for idx, ex_epoch in enumerate(candidates):
                if idx in used:
                    continue
                diff = abs(inc_epoch - ex_epoch)
                # Match exact timestamp (±5s) or CET/CEST 1h/2h timezone offset from legacy CSV imports
                if diff <= 5.0 or abs(diff - 3600.0) <= 5.0 or abs(diff - 7200.0) <= 5.0:
                    used.add(idx)
                    found_dup = True
                    break

            if found_dup:
                skipped += 1
                continue

            existing_ids.add(tx["id"])
            to_save.append(tx)

        return to_save, skipped

    async def sync_exchange(
        self,
        exchange_id: str,
        client: Optional[httpx.AsyncClient] = None,
    ) -> Dict[str, Any]:
        configs = self._load_configs()
        connector = self._build_connector(exchange_id)
        existing_txs = self.storage.get_transactions()

        try:
            async def _run(http_client: httpx.AsyncClient) -> List[Dict[str, Any]]:
                if exchange_id == "binance":
                    known = [
                        tx["asset"] for tx in existing_txs
                        if _exchange_family(tx.get("exchange", "")) == "binance"
                    ]
                    return await connector.fetch_transactions(http_client, known_assets=known)
                return await connector.fetch_transactions(http_client)

            if client is not None:
                fetched = await _run(client)
            else:
                async with httpx.AsyncClient() as own_client:
                    fetched = await _run(own_client)

            to_save, skipped = self.deduplicate_against_existing(fetched, existing_txs)
            saved = self.storage.upsert_transactions(to_save) if to_save else 0

            cfg = dict(configs.get(exchange_id) or {})
            cfg["lastSyncAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
            cfg["lastSyncAdded"] = saved
            cfg["lastSyncTotal"] = len(fetched)
            cfg["lastError"] = None
            configs[exchange_id] = cfg
            self._save_configs(configs)

            logger.info(
                "API-Sync %s abgeschlossen: %d abgerufen, %d neu gespeichert, %d Duplikate übersprungen.",
                exchange_id,
                len(fetched),
                saved,
                skipped,
            )
            return {
                "exchange": exchange_id,
                "fetched": len(fetched),
                "added": saved,
                "skippedDuplicates": skipped,
                "lastSyncAt": cfg["lastSyncAt"],
            }
        except Exception as exc:
            cfg = dict(configs.get(exchange_id) or {})
            cfg["lastError"] = str(exc)
            configs[exchange_id] = cfg
            self._save_configs(configs)
            logger.error("API-Sync %s fehlgeschlagen: %s", exchange_id, exc)
            raise

    async def sync_all_configured(self, client: Optional[httpx.AsyncClient] = None) -> Dict[str, Any]:
        status = self.list_exchanges()
        configured_ids = [e["id"] for e in status["exchanges"] if e["configured"]]
        results: List[Dict[str, Any]] = []
        errors: List[Dict[str, str]] = []
        total_added = 0
        for ex_id in configured_ids:
            try:
                res = await self.sync_exchange(ex_id, client=client)
                results.append(res)
                total_added += int(res.get("added", 0))
            except Exception as exc:
                errors.append({"exchange": ex_id, "error": str(exc)})
        return {
            "syncedExchanges": len(results),
            "totalAdded": total_added,
            "results": results,
            "errors": errors,
        }
