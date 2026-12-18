"""Unit and API integration tests for Kryptotracker backend."""

from __future__ import annotations

import asyncio
from datetime import date
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

from backend.price_tracker import PriceTracker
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

    # Time-bucketed downsampling prevents dense recent polling from crowding out earlier periods
    eth_points = [
        {"symbol": "ETH", "timestamp": 1700000000 + i * 86400 * 30, "price_eur": 2000.0 + i, "price_usd": 2200.0, "source": "Hist"}
        for i in range(10)
    ]
    base_recent = 1700000000 + 10 * 86400 * 30
    for j in range(100):
        eth_points.append(
            {"symbol": "ETH", "timestamp": base_recent + j * 60, "price_eur": 3500.0, "price_usd": 3850.0, "source": "Live"}
        )
    st.record_price_points(eth_points)
    sampled_eth = st.get_price_history("ETH", range_key="all", max_points=10)
    assert len(sampled_eth) <= 11
    assert sampled_eth[0]["timestamp"] == 1700000000
    assert sampled_eth[-1]["timestamp"] == base_recent + 99 * 60
    earlier_count = sum(1 for p in sampled_eth if p["timestamp"] < base_recent)
    assert earlier_count >= 7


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

    from backend import APP_VERSION

    r_ver = client.get("/api/version")
    assert r_ver.status_code == 200
    assert r_ver.json()["version"] == APP_VERSION

    import logging
    logging.getLogger("Kryptotracker.test").error("Test-Fehlermeldung für Diagnose-Log")
    r_logs = client.get("/api/logs?level=ERROR&limit=50")
    assert r_logs.status_code == 200
    entries = r_logs.json()["entries"]
    assert any("Test-Fehlermeldung für Diagnose-Log" in e["message"] for e in entries)

    r_clear = client.delete("/api/logs")
    assert r_clear.status_code == 200
    assert r_clear.json()["cleared"] is True
