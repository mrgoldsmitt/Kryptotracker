"""Unit and API tests for free read-only Exchange API Sync connectors."""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from backend.exchange_sync import (
    BinanceConnector,
    BitpandaConnector,
    BitvavoConnector,
    CoinbaseConnector,
    ExchangeSyncService,
    build_coinbase_cdp_jwt,
    sign_binance_query,
    sign_bitvavo_request,
)
from backend.price_tracker import PriceTracker
from backend.server import app
from backend.storage import StorageManager


def _mock_resp(payload, status_code: int = 200):
    resp = MagicMock()
    resp.status_code = status_code
    resp.json.return_value = payload
    resp.text = str(payload)
    return resp


def test_bitvavo_signing_and_history_mapping():
    sig = sign_bitvavo_request("secret123", "1700000000000", "GET", "/v2/account/history?page=1&maxItems=100", "")
    assert len(sig) == 64

    conn = BitvavoConnector("key", "secret123", {"EUR": 1.0, "USD": 1.10})
    mock_client = AsyncMock()
    mock_client.get.side_effect = [
        _mock_resp({"time": 1797371045000}),
        _mock_resp(
            {
                "items": [
                    {
                        "transactionId": "bv-1",
                        "executedAt": "2026-03-01T10:00:00.000Z",
                        "type": "buy",
                        "sentCurrency": "EUR",
                        "sentAmount": "100.00",
                        "receivedCurrency": "BTC",
                        "receivedAmount": "0.00125",
                        "feesAmount": "0.25",
                        "feesCurrency": "EUR",
                    },
                    {
                        "transactionId": "bv-2",
                        "executedAt": "2026-03-02T10:00:00.000Z",
                        "type": "staking",
                        "receivedCurrency": "SOL",
                        "receivedAmount": "0.05",
                    },
                    {
                        "transactionId": "bv-fiat",
                        "executedAt": "2026-03-02T11:00:00.000Z",
                        "type": "deposit",
                        "receivedCurrency": "EUR",
                        "receivedAmount": "200.00",
                    },
                ],
                "totalPages": 1,
            }
        ),
    ]

    txs = asyncio.run(conn.fetch_transactions(mock_client))
    assert len(txs) == 2
    assert txs[0]["type"] == "BUY"
    assert txs[0]["asset"] == "BTC"
    assert txs[0]["amount"] == pytest.approx(0.00125)
    assert txs[0]["priceEur"] == pytest.approx(100.0)
    assert txs[0]["feeEur"] == pytest.approx(0.25)
    assert txs[1]["type"] == "STAKING"
    assert txs[1]["asset"] == "SOL"


def test_bitpanda_public_operations_mapping():
    conn = BitpandaConnector("bp-key", {"EUR": 1.0, "USD": 1.10})
    mock_client = AsyncMock()
    mock_client.get.side_effect = [
        _mock_resp(
            {
                "data": [
                    {
                        "operation_id": "op-sp-1",
                        "operation_type": "savings_plan",
                        "transactions": [
                            {
                                "transaction_id": "leg-fiat",
                                "currency_id": "eur-uuid",
                                "wallet_type": "MAIN",
                                "asset_amount": {"value": "20.00", "currency_id": "eur-uuid"},
                                "transaction_type": "buy",
                                "flow": "OUTGOING",
                                "credited_at": "2026-12-01T19:16:57.863Z",
                                "trade": {"trade_id": "tr-1", "fee": {"value": "0.20"}, "to_eur_rate": "1"},
                            },
                            {
                                "transaction_id": "leg-btc",
                                "asset_id": "btc-uuid",
                                "wallet_type": "MAIN",
                                "asset_amount": {"value": "0.00035131", "asset_id": "btc-uuid"},
                                "transaction_type": "buy",
                                "flow": "INCOMING",
                                "credited_at": "2026-12-01T19:16:57.863Z",
                                "trade": {"trade_id": "tr-1", "fee": {"value": "0.20"}, "to_eur_rate": "1"},
                            },
                        ],
                    },
                    {
                        "operation_id": "op-rew-1",
                        "operation_type": "reward",
                        "transactions": [
                            {
                                "transaction_id": "leg-rew",
                                "asset_id": "usdc-uuid",
                                "wallet_type": "STAKING",
                                "asset_amount": {"value": "0.05", "asset_id": "usdc-uuid"},
                                "flow": "INCOMING",
                                "credited_at": "2026-12-08T16:11:37Z",
                            }
                        ],
                    },
                    {
                        "operation_id": "op-stake-skip",
                        "operation_type": "stake",
                        "transactions": [
                            {
                                "transaction_id": "leg-stake",
                                "asset_id": "usdc-uuid",
                                "asset_amount": {"value": "39.0", "asset_id": "usdc-uuid"},
                                "flow": "OUTGOING",
                                "credited_at": "2026-09-26T15:04:46Z",
                            }
                        ],
                    },
                ],
                "next_cursor": None,
                "has_next_page": False,
            }
        ),
        _mock_resp(
            {
                "data": [
                    {"id": "btc-uuid", "symbol": "BTC", "group": "coin", "type": "cryptocoin"},
                    {"id": "usdc-uuid", "symbol": "USDC", "group": "coin", "type": "cryptocoin"},
                ],
                "next_cursor": None,
                "has_next_page": False,
            }
        ),
    ]

    txs = asyncio.run(conn.fetch_transactions(mock_client))
    assert len(txs) == 2
    assert txs[0]["exchange"] == "Bitpanda"
    assert txs[0]["type"] == "BUY"
    assert txs[0]["asset"] == "BTC"
    assert txs[0]["amount"] == pytest.approx(0.00035131)
    assert txs[0]["priceEur"] == pytest.approx(20.0)
    assert txs[0]["feeEur"] == pytest.approx(0.20)
    assert txs[1]["type"] == "STAKING"
    assert txs[1]["asset"] == "USDC"


def test_coinbase_cdp_jwt_and_transactions_mapping():
    priv_key = ec.generate_private_key(ec.SECP256R1())
    pem = priv_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")

    token = build_coinbase_cdp_jwt("organizations/org1/apiKeys/key1", pem, "GET", "/v2/accounts?limit=100")
    decoded = jwt.decode(token, priv_key.public_key(), algorithms=["ES256"])
    assert decoded["sub"] == "organizations/org1/apiKeys/key1"
    assert decoded["iss"] == "cdp"
    assert decoded["uri"] == "GET api.coinbase.com/v2/accounts"

    conn = CoinbaseConnector("organizations/org1/apiKeys/key1", pem, {"EUR": 1.0, "USD": 1.10})
    mock_client = AsyncMock()
    mock_client.get.side_effect = [
        _mock_resp({"data": {"iso": "2026-12-15T21:44:05Z", "epoch": 1797371045}}),
        _mock_resp(
            {
                "data": [
                    {"id": "acc-eur", "currency": {"code": "EUR"}},
                    {"id": "acc-eth", "currency": {"code": "ETH"}},
                ],
                "pagination": {"next_uri": None},
            }
        ),
        _mock_resp(
            {
                "data": [
                    {
                        "id": "cb-tx-1",
                        "type": "buy",
                        "status": "completed",
                        "amount": {"amount": "0.05", "currency": "ETH"},
                        "native_amount": {"amount": "110.00", "currency": "USD"},
                        "created_at": "2026-05-01T10:00:00Z",
                    },
                    {
                        "id": "cb-tx-2",
                        "type": "staking_reward",
                        "status": "completed",
                        "amount": {"amount": "0.0002", "currency": "ETH"},
                        "native_amount": {"amount": "0.40", "currency": "EUR"},
                        "created_at": "2026-05-02T10:00:00Z",
                    },
                    {
                        "id": "cb-vault",
                        "type": "staking_transfer",
                        "status": "completed",
                        "amount": {"amount": "-0.05", "currency": "ETH"},
                        "native_amount": {"amount": "-100.00", "currency": "EUR"},
                        "created_at": "2026-05-03T10:00:00Z",
                    },
                ],
                "pagination": {"next_uri": None},
            }
        ),
    ]

    txs = asyncio.run(conn.fetch_transactions(mock_client))
    assert len(txs) == 2
    assert txs[0]["type"] == "BUY"
    assert txs[0]["priceEur"] == pytest.approx(100.0, rel=1e-4)  # 110 USD / 1.10
    assert txs[1]["type"] == "STAKING"
    assert txs[1]["priceEur"] == pytest.approx(0.40)


def test_binance_signing_and_sync_mapping():
    sig = sign_binance_query("sec", "symbol=BTCEUR&timestamp=1700000000000")
    assert len(sig) == 64

    conn = BinanceConnector("key", "sec", {"EUR": 1.0, "USD": 1.10})
    mock_client = AsyncMock()

    async def fake_get(url, headers=None, timeout=20.0):
        if "/api/v3/time" in url:
            return _mock_resp({"serverTime": 1797371045000})
        if "/api/v3/account" in url:
            return _mock_resp({"balances": [{"asset": "BTC", "free": "0.01", "locked": "0"}]})
        if "/sapi/v1/capital/deposit/hisrec" in url:
            return _mock_resp(
                [{"id": "d1", "coin": "BTC", "amount": "0.01", "status": 1, "insertTime": 1700000000000, "txId": "0x1"}]
            )
        if "/sapi/v1/capital/withdraw/history" in url:
            return _mock_resp([])
        if "/sapi/v1/convert/tradeFlow" in url:
            return _mock_resp({"list": []})
        if "/api/v3/myTrades" in url and "symbol=BTCEUR" in url:
            return _mock_resp(
                [
                    {
                        "id": 999,
                        "qty": "0.005",
                        "quoteQty": "300.00",
                        "commission": "0.30",
                        "commissionAsset": "EUR",
                        "isBuyer": True,
                        "time": 1700003600000,
                    }
                ]
            )
        return _mock_resp({"code": -1121, "msg": "Invalid symbol."}, status_code=400)

    mock_client.get.side_effect = fake_get
    txs = asyncio.run(conn.fetch_transactions(mock_client))
    assert len(txs) == 2
    types = {t["type"]: t for t in txs}
    assert types["TRANSFER_IN"]["asset"] == "BTC"
    assert types["BUY"]["priceEur"] == pytest.approx(300.0)
    assert types["BUY"]["feeEur"] == pytest.approx(0.30)


def test_deduplication_against_existing_csv_rows(tmp_path):
    st = StorageManager(db_path=str(tmp_path / "sync.db"))
    tracker = PriceTracker(st)
    svc = ExchangeSyncService(st, tracker)

    # Pre-existing CSV row imported earlier (exchange name with username & .152Z ms)
    st.upsert_transactions(
        [
            {
                "id": "tx_bitvavo_legacy_0",
                "timestamp": "2026-03-01T10:00:01.152Z",
                "type": "BUY",
                "asset": "BTC",
                "amount": 0.00125,
                "priceEur": 100.0,
                "feeEur": 0.25,
                "exchange": "Bitvavo",
            }
        ]
    )
    svc.save_config("bitvavo", {"apiKey": "k1234567890", "apiSecret": "s1234567890"})

    mock_client = AsyncMock()
    mock_client.get.return_value = _mock_resp(
        {
            "items": [
                {
                    "transactionId": "bv-dup",
                    "executedAt": "2026-03-01T10:00:00.000Z",  # within 5s of CSV row
                    "type": "buy",
                    "sentCurrency": "EUR",
                    "sentAmount": "100.00",
                    "receivedCurrency": "BTC",
                    "receivedAmount": "0.00125",
                },
                {
                    "transactionId": "bv-new",
                    "executedAt": "2026-03-10T12:00:00.000Z",
                    "type": "buy",
                    "sentCurrency": "EUR",
                    "sentAmount": "50.00",
                    "receivedCurrency": "ETH",
                    "receivedAmount": "0.02",
                },
            ],
            "totalPages": 1,
        }
    )

    res1 = asyncio.run(svc.sync_exchange("bitvavo", client=mock_client))
    assert res1["fetched"] == 2
    assert res1["added"] == 1
    assert res1["skippedDuplicates"] == 1
    assert len(st.get_transactions()) == 2

    # Second sync with same API response must add 0
    res2 = asyncio.run(svc.sync_exchange("bitvavo", client=mock_client))
    assert res2["added"] == 0
    assert res2["skippedDuplicates"] == 2


def test_exchange_api_endpoints_mask_secrets():
    client = TestClient(app)
    r_list = client.get("/api/exchanges")
    assert r_list.status_code == 200
    body = r_list.json()
    assert len(body["exchanges"]) == 4
    assert len(body["csvOnlyExchanges"]) == 3

    r_save = client.put(
        "/api/exchanges/bitvavo/config",
        json={"apiKey": "TESTKEY1234567890", "apiSecret": "SUPERSECRETVALUE"},
    )
    assert r_save.status_code == 200

    r_list2 = client.get("/api/exchanges")
    bv = [e for e in r_list2.json()["exchanges"] if e["id"] == "bitvavo"][0]
    assert bv["configured"] is True
    assert bv["apiKeyMasked"] == "TEST…7890"
    assert "SUPERSECRETVALUE" not in str(r_list2.json())

    r_del = client.delete("/api/exchanges/bitvavo/config")
    assert r_del.status_code == 200
