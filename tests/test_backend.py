"""Unit and API integration tests for Kryptotracker backend."""

from __future__ import annotations

import asyncio
from datetime import date
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

from backend.price_tracker import PriceTracker
from backend.savings_plans import SavingsPlanEngine, compute_next_execution_date, compute_upcoming_dates
from backend.server import app
from backend.storage import StorageManager


def test_storage_transactions_and_settings(tmp_path):
    db_file = str(tmp_path / "test.db")
    st = StorageManager(db_path=db_file)

    txs = [
        {
            "id": "tx_1",
            "timestamp": "2025-01-10T12:00:00.000Z",
            "type": "BUY",
            "asset": "btc",
            "amount": 0.5,
            "priceEur": 40000.0,
            "feeEur": 10.0,
            "exchange": "Bitvavo",
            "notes": "Test buy",
        }
    ]
    assert st.upsert_transactions(txs) == 1
    loaded = st.get_transactions()
    assert len(loaded) == 1
    assert loaded[0]["asset"] == "BTC"
    assert loaded[0]["amount"] == 0.5
    assert st.get_active_assets() == ["BTC"]

    st.set_setting("username", "Sebastian")
    assert st.get_setting("username") == "Sebastian"
    assert st.get_all_settings()["username"] == "Sebastian"

    assert st.delete_transaction("tx_1") is True
    assert st.get_transactions() == []


def test_price_tracker_freecryptoapi_and_history(tmp_path):
    db_file = str(tmp_path / "prices.db")
    st = StorageManager(db_path=db_file)
    st.set_setting("freecryptoapi_key", "demo-key-123")
    tracker = PriceTracker(st)
    tracker.fx_rates = {"EUR": 1.0, "USD": 1.10, "CHF": 0.95, "GBP": 0.85}
    tracker._fx_updated_at = 9999999999.0

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "symbols": [
            {"symbol": "BTC", "last": 99000.0, "daily_change_percentage": 2.5, "volume": 1000000}
        ]
    }

    mock_client = AsyncMock()
    mock_client.get.return_value = mock_resp

    res = asyncio.run(tracker._fetch_freecryptoapi(["BTC"], mock_client))
    assert "BTC" in res
    assert res["BTC"]["source"] == "FreeCryptoAPI"
    assert res["BTC"]["usd"] == 99000.0
    assert res["BTC"]["eur"] == pytest.approx(99000.0 / 1.10, rel=1e-4)

    st.record_price_points(
        [
            {"symbol": "BTC", "timestamp": 1700000000, "price_eur": 35000.0, "price_usd": 38000.0, "source": "Test"},
            {"symbol": "BTC", "timestamp": 1700003600, "price_eur": 35500.0, "price_usd": 38500.0, "source": "Test"},
        ]
    )
    hist = st.get_price_history("BTC", range_key="all")
    assert len(hist) == 2
    assert hist[1]["priceEur"] == 35500.0


def test_savings_plan_schedule_and_multicurrency_execution(tmp_path):
    db_file = str(tmp_path / "savings.db")
    st = StorageManager(db_path=db_file)
    tracker = PriceTracker(st)
    tracker.fx_rates = {"EUR": 1.0, "USD": 1.10, "CHF": 0.90, "GBP": 0.85}
    tracker._fx_updated_at = 9999999999.0
    tracker.latest_prices["ETH"] = {"symbol": "ETH", "eur": 3000.0, "usd": 3300.0, "source": "Test"}

    engine = SavingsPlanEngine(st, tracker)

    plan = st.upsert_savings_plan(
        {
            "id": "plan_chf_1",
            "name": "ETH Schweiz Sparplan",
            "asset": "ETH",
            "amount": 90.0,
            "currency": "CHF",
            "frequency": "monthly",
            "executionDay": 15,
            "startDate": "2026-01-01",
            "exchange": "SwissBorg",
            "feePercent": 1.0,
            "feeFixed": 0.0,
            "active": True,
            "autoRecordToLedger": True,
        }
    )

    nxt = compute_next_execution_date(plan, from_date=date(2026, 1, 1))
    assert nxt == date(2026, 1, 15)
    upcoming = compute_upcoming_dates(plan, count=3)
    assert upcoming == ["2026-01-15", "2026-02-15", "2026-03-15"]

    # Execute plan: 90 CHF / 0.90 = 100 EUR gross; 1% fee = 1 EUR -> 99 EUR net -> 99 / 3000 = 0.033 ETH
    exe = asyncio.run(engine.execute_plan("plan_chf_1", override_price_eur=3000.0))
    assert exe["eurAmount"] == pytest.approx(100.0, rel=1e-4)
    assert exe["feeEur"] == pytest.approx(1.0, rel=1e-4)
    assert exe["assetAmount"] == pytest.approx(0.033, rel=1e-4)
    assert exe["txId"] is not None

    # Auto-ledger BUY transaction created
    txs = st.get_transactions()
    assert len(txs) == 1
    assert txs[0]["type"] == "BUY"
    assert txs[0]["asset"] == "ETH"
    assert txs[0]["amount"] == pytest.approx(0.033, rel=1e-4)

    stats = engine.get_plan_with_stats(st.get_savings_plan("plan_chf_1"))["stats"]
    assert stats["executionCount"] == 1
    assert stats["totalInvestedEur"] == pytest.approx(100.0, rel=1e-4)


def test_fastapi_endpoints():
    client = TestClient(app)

    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.json()["status"] == "ok"

    r_net = client.get("/api/network-info")
    assert r_net.status_code == 200
    assert "lan_url" in r_net.json()

    r_qr = client.get("/api/qrcode")
    assert r_qr.status_code == 200
    assert len(r_qr.content) > 50

    r_batch = client.post("/api/prices/history/batch", json={"symbols": ["BTC", "ETH"], "range": "7d"})
    assert r_batch.status_code == 200
    data = r_batch.json()
    assert data["range"] == "7d"
    assert "BTC" in data["histories"]
    assert "ETH" in data["histories"]

    r_ver = client.get("/api/version")
    assert r_ver.status_code == 200
    assert r_ver.json()["version"] == "2.1.1"

    import logging
    logging.getLogger("Kryptotracker.test").error("Test-Fehlermeldung für Diagnose-Log")
    r_logs = client.get("/api/logs?level=ERROR&limit=50")
    assert r_logs.status_code == 200
    entries = r_logs.json()["entries"]
    assert any("Test-Fehlermeldung für Diagnose-Log" in e["message"] for e in entries)

    r_clear = client.delete("/api/logs")
    assert r_clear.status_code == 200
    assert r_clear.json()["cleared"] is True
