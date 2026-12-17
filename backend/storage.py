"""SQLite persistence layer for Kryptotracker (transactions, settings, price history, savings plans)."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import threading
import time
from typing import Any, Dict, List, Optional


def get_base_dir() -> str:
    if getattr(sys, "frozen", False):
        return os.path.dirname(sys.executable)
    return os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def get_default_db_path() -> str:
    return os.path.join(get_base_dir(), "data", "kryptotracker.db")


RANGE_SECONDS: Dict[str, int] = {
    "24h": 24 * 3600,
    "7d": 7 * 24 * 3600,
    "30d": 30 * 24 * 3600,
    "90d": 90 * 24 * 3600,
    "1y": 365 * 24 * 3600,
}


class StorageManager:
    """Thread-safe SQLite storage manager for all Kryptotracker data."""

    def __init__(self, db_path: Optional[str] = None):
        self.db_path = db_path or get_default_db_path()
        parent = os.path.dirname(self.db_path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        self._lock = threading.Lock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS transactions (
                    id TEXT PRIMARY KEY,
                    timestamp TEXT NOT NULL,
                    type TEXT NOT NULL,
                    asset TEXT NOT NULL,
                    amount REAL NOT NULL,
                    price_eur REAL NOT NULL DEFAULT 0,
                    fee_eur REAL NOT NULL DEFAULT 0,
                    exchange TEXT NOT NULL DEFAULT '',
                    linked_transfer_id TEXT,
                    notes TEXT,
                    is_error INTEGER DEFAULT 0,
                    error_message TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_tx_timestamp ON transactions(timestamp);
                CREATE INDEX IF NOT EXISTS idx_tx_asset ON transactions(asset);

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS price_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    symbol TEXT NOT NULL,
                    timestamp INTEGER NOT NULL,
                    price_eur REAL NOT NULL DEFAULT 0,
                    price_usd REAL NOT NULL DEFAULT 0,
                    change_24h REAL DEFAULT 0,
                    market_cap REAL DEFAULT 0,
                    volume_24h REAL DEFAULT 0,
                    source TEXT DEFAULT '',
                    UNIQUE(symbol, timestamp)
                );
                CREATE INDEX IF NOT EXISTS idx_price_sym_ts ON price_history(symbol, timestamp);

                CREATE TABLE IF NOT EXISTS savings_plans (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    asset TEXT NOT NULL,
                    amount REAL NOT NULL,
                    currency TEXT NOT NULL DEFAULT 'EUR',
                    frequency TEXT NOT NULL DEFAULT 'monthly',
                    execution_day INTEGER NOT NULL DEFAULT 1,
                    start_date TEXT NOT NULL,
                    end_date TEXT,
                    exchange TEXT NOT NULL DEFAULT 'Sparplan',
                    fee_percent REAL NOT NULL DEFAULT 0,
                    fee_fixed REAL NOT NULL DEFAULT 0,
                    active INTEGER NOT NULL DEFAULT 1,
                    auto_record_to_ledger INTEGER NOT NULL DEFAULT 1,
                    last_executed_at TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS savings_executions (
                    id TEXT PRIMARY KEY,
                    plan_id TEXT NOT NULL,
                    executed_at TEXT NOT NULL,
                    fiat_amount REAL NOT NULL,
                    currency TEXT NOT NULL,
                    fx_rate_to_eur REAL NOT NULL,
                    eur_amount REAL NOT NULL,
                    fee_eur REAL NOT NULL DEFAULT 0,
                    asset TEXT NOT NULL,
                    asset_price_eur REAL NOT NULL,
                    asset_amount REAL NOT NULL,
                    tx_id TEXT,
                    FOREIGN KEY (plan_id) REFERENCES savings_plans(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_exec_plan ON savings_executions(plan_id, executed_at);
                """
            )
            conn.commit()

    # --- Transactions ---

    @staticmethod
    def _row_to_tx(row: sqlite3.Row) -> Dict[str, Any]:
        tx: Dict[str, Any] = {
            "id": row["id"],
            "timestamp": row["timestamp"],
            "type": row["type"],
            "asset": row["asset"],
            "amount": float(row["amount"]),
            "priceEur": float(row["price_eur"]),
            "feeEur": float(row["fee_eur"]),
            "exchange": row["exchange"],
        }
        if row["linked_transfer_id"]:
            tx["linkedTransferId"] = row["linked_transfer_id"]
        if row["notes"] is not None:
            tx["notes"] = row["notes"]
        if row["is_error"]:
            tx["isError"] = bool(row["is_error"])
        if row["error_message"]:
            tx["errorMessage"] = row["error_message"]
        return tx

    def get_transactions(self) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM transactions ORDER BY timestamp ASC").fetchall()
            return [self._row_to_tx(r) for r in rows]

    def get_active_assets(self) -> List[str]:
        fiat = {"EUR", "USD", "CHF", "GBP", "EURC", "EURCV"}
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT DISTINCT UPPER(TRIM(asset)) AS sym FROM transactions").fetchall()
            return sorted([r["sym"] for r in rows if r["sym"] and r["sym"] not in fiat])

    def upsert_transactions(self, txs: List[Dict[str, Any]]) -> int:
        if not txs:
            return 0
        with self._lock, self._connect() as conn:
            for tx in txs:
                conn.execute(
                    """
                    INSERT INTO transactions (
                        id, timestamp, type, asset, amount, price_eur, fee_eur,
                        exchange, linked_transfer_id, notes, is_error, error_message
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        timestamp=excluded.timestamp,
                        type=excluded.type,
                        asset=excluded.asset,
                        amount=excluded.amount,
                        price_eur=excluded.price_eur,
                        fee_eur=excluded.fee_eur,
                        exchange=excluded.exchange,
                        linked_transfer_id=excluded.linked_transfer_id,
                        notes=excluded.notes,
                        is_error=excluded.is_error,
                        error_message=excluded.error_message
                    """,
                    (
                        str(tx["id"]),
                        str(tx["timestamp"]),
                        str(tx["type"]),
                        str(tx["asset"]).strip().upper(),
                        float(tx.get("amount", 0)),
                        float(tx.get("priceEur", 0) or 0),
                        float(tx.get("feeEur", 0) or 0),
                        str(tx.get("exchange", "")),
                        tx.get("linkedTransferId"),
                        tx.get("notes"),
                        1 if tx.get("isError") else 0,
                        tx.get("errorMessage"),
                    ),
                )
            conn.commit()
            return len(txs)

    def delete_transaction(self, tx_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
            conn.commit()
            return cur.rowcount > 0

    def clear_transactions(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM transactions")
            conn.commit()

    # --- Settings ---

    def get_all_settings(self) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT key, value FROM settings").fetchall()
            out: Dict[str, Any] = {}
            for r in rows:
                try:
                    out[r["key"]] = json.loads(r["value"])
                except Exception:
                    out[r["key"]] = r["value"]
            return out

    def get_setting(self, key: str, default: Any = None) -> Any:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
            if not row:
                return default
            try:
                return json.loads(row["value"])
            except Exception:
                return row["value"]

    def set_setting(self, key: str, value: Any) -> None:
        encoded = json.dumps(value, ensure_ascii=False)
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, encoded),
            )
            conn.commit()

    # --- Price History ---

    def record_price_points(self, points: List[Dict[str, Any]]) -> int:
        if not points:
            return 0
        with self._lock, self._connect() as conn:
            for pt in points:
                sym = str(pt["symbol"]).strip().upper()
                ts = int(pt["timestamp"])
                conn.execute(
                    """
                    INSERT INTO price_history (
                        symbol, timestamp, price_eur, price_usd, change_24h, market_cap, volume_24h, source
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(symbol, timestamp) DO UPDATE SET
                        price_eur=excluded.price_eur,
                        price_usd=excluded.price_usd,
                        change_24h=excluded.change_24h,
                        market_cap=excluded.market_cap,
                        volume_24h=excluded.volume_24h,
                        source=excluded.source
                    """,
                    (
                        sym,
                        ts,
                        float(pt.get("price_eur", 0) or 0),
                        float(pt.get("price_usd", 0) or 0),
                        float(pt.get("change_24h", 0) or 0),
                        float(pt.get("market_cap", 0) or 0),
                        float(pt.get("volume_24h", 0) or 0),
                        str(pt.get("source", "")),
                    ),
                )
            conn.commit()
            return len(points)

    def get_price_history(
        self, symbol: str, range_key: str = "7d", max_points: int = 400
    ) -> List[Dict[str, Any]]:
        sym = symbol.strip().upper()
        now = int(time.time())
        since = 0
        if range_key in RANGE_SECONDS:
            since = now - RANGE_SECONDS[range_key]

        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT symbol, timestamp, price_eur, price_usd, change_24h, market_cap, volume_24h, source
                FROM price_history
                WHERE symbol = ? AND timestamp >= ?
                ORDER BY timestamp ASC
                """,
                (sym, since),
            ).fetchall()

        items = [
            {
                "symbol": r["symbol"],
                "timestamp": int(r["timestamp"]),
                "priceEur": float(r["price_eur"]),
                "priceUsd": float(r["price_usd"]),
                "change24h": float(r["change_24h"] or 0),
                "marketCap": float(r["market_cap"] or 0),
                "volume24h": float(r["volume_24h"] or 0),
                "source": r["source"] or "",
            }
            for r in rows
        ]

        if max_points > 0 and len(items) > max_points:
            min_ts = items[0]["timestamp"]
            max_ts = items[-1]["timestamp"]
            span = max_ts - min_ts
            if span <= 0:
                return items[-max_points:]
            bucket_sec = span / max(1, max_points - 1)
            sampled: List[Dict[str, Any]] = [items[0]]
            last_bucket = 0
            for item in items[1:-1]:
                bucket = int((item["timestamp"] - min_ts) / bucket_sec)
                if bucket != last_bucket:
                    sampled.append(item)
                    last_bucket = bucket
                elif last_bucket > 0:
                    sampled[-1] = item
            if sampled[-1]["timestamp"] != items[-1]["timestamp"]:
                sampled.append(items[-1])
            return sampled
        return items

    def get_latest_prices_from_db(self) -> Dict[str, Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT p.*
                FROM price_history p
                INNER JOIN (
                    SELECT symbol, MAX(timestamp) AS max_ts
                    FROM price_history
                    GROUP BY symbol
                ) latest ON p.symbol = latest.symbol AND p.timestamp = latest.max_ts
                """
            ).fetchall()
        out: Dict[str, Dict[str, Any]] = {}
        for r in rows:
            out[r["symbol"]] = {
                "symbol": r["symbol"],
                "eur": float(r["price_eur"]),
                "usd": float(r["price_usd"]),
                "change24h": float(r["change_24h"] or 0),
                "marketCap": float(r["market_cap"] or 0),
                "volume24h": float(r["volume_24h"] or 0),
                "source": r["source"] or "cache",
                "timestamp": int(r["timestamp"]),
            }
        return out

    # --- Savings Plans ---

    @staticmethod
    def _row_to_plan(row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "asset": row["asset"],
            "amount": float(row["amount"]),
            "currency": row["currency"],
            "frequency": row["frequency"],
            "executionDay": int(row["execution_day"]),
            "startDate": row["start_date"],
            "endDate": row["end_date"],
            "exchange": row["exchange"],
            "feePercent": float(row["fee_percent"]),
            "feeFixed": float(row["fee_fixed"]),
            "active": bool(row["active"]),
            "autoRecordToLedger": bool(row["auto_record_to_ledger"]),
            "lastExecutedAt": row["last_executed_at"],
            "createdAt": row["created_at"],
        }

    def get_savings_plans(self) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM savings_plans ORDER BY created_at DESC").fetchall()
            return [self._row_to_plan(r) for r in rows]

    def get_savings_plan(self, plan_id: str) -> Optional[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM savings_plans WHERE id = ?", (plan_id,)).fetchone()
            return self._row_to_plan(row) if row else None

    def upsert_savings_plan(self, plan: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO savings_plans (
                    id, name, asset, amount, currency, frequency, execution_day,
                    start_date, end_date, exchange, fee_percent, fee_fixed,
                    active, auto_record_to_ledger, last_executed_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name=excluded.name,
                    asset=excluded.asset,
                    amount=excluded.amount,
                    currency=excluded.currency,
                    frequency=excluded.frequency,
                    execution_day=excluded.execution_day,
                    start_date=excluded.start_date,
                    end_date=excluded.end_date,
                    exchange=excluded.exchange,
                    fee_percent=excluded.fee_percent,
                    fee_fixed=excluded.fee_fixed,
                    active=excluded.active,
                    auto_record_to_ledger=excluded.auto_record_to_ledger,
                    last_executed_at=excluded.last_executed_at
                """,
                (
                    str(plan["id"]),
                    str(plan["name"]),
                    str(plan["asset"]).strip().upper(),
                    float(plan["amount"]),
                    str(plan.get("currency", "EUR")).strip().upper(),
                    str(plan.get("frequency", "monthly")),
                    int(plan.get("executionDay", 1)),
                    str(plan["startDate"]),
                    plan.get("endDate"),
                    str(plan.get("exchange", "Sparplan")),
                    float(plan.get("feePercent", 0) or 0),
                    float(plan.get("feeFixed", 0) or 0),
                    1 if plan.get("active", True) else 0,
                    1 if plan.get("autoRecordToLedger", True) else 0,
                    plan.get("lastExecutedAt"),
                    str(plan.get("createdAt") or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())),
                ),
            )
            conn.commit()
        return self.get_savings_plan(str(plan["id"])) or plan

    def delete_savings_plan(self, plan_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM savings_plans WHERE id = ?", (plan_id,))
            conn.commit()
            return cur.rowcount > 0

    def add_savings_execution(self, exe: Dict[str, Any]) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO savings_executions (
                    id, plan_id, executed_at, fiat_amount, currency, fx_rate_to_eur,
                    eur_amount, fee_eur, asset, asset_price_eur, asset_amount, tx_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(exe["id"]),
                    str(exe["planId"]),
                    str(exe["executedAt"]),
                    float(exe["fiatAmount"]),
                    str(exe["currency"]).upper(),
                    float(exe["fxRateToEur"]),
                    float(exe["eurAmount"]),
                    float(exe.get("feeEur", 0) or 0),
                    str(exe["asset"]).upper(),
                    float(exe["assetPriceEur"]),
                    float(exe["assetAmount"]),
                    exe.get("txId"),
                ),
            )
            conn.execute(
                "UPDATE savings_plans SET last_executed_at = ? WHERE id = ?",
                (str(exe["executedAt"]), str(exe["planId"])),
            )
            conn.commit()

    def get_savings_executions(self, plan_id: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            if plan_id:
                rows = conn.execute(
                    "SELECT * FROM savings_executions WHERE plan_id = ? ORDER BY executed_at DESC",
                    (plan_id,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM savings_executions ORDER BY executed_at DESC").fetchall()
            return [
                {
                    "id": r["id"],
                    "planId": r["plan_id"],
                    "executedAt": r["executed_at"],
                    "fiatAmount": float(r["fiat_amount"]),
                    "currency": r["currency"],
                    "fxRateToEur": float(r["fx_rate_to_eur"]),
                    "eurAmount": float(r["eur_amount"]),
                    "feeEur": float(r["fee_eur"]),
                    "asset": r["asset"],
                    "assetPriceEur": float(r["asset_price_eur"]),
                    "assetAmount": float(r["asset_amount"]),
                    "txId": r["tx_id"],
                }
                for r in rows
            ]
