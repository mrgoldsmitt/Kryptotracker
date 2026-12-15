"""FastAPI REST API, WebSocket live streaming, mDNS LAN discovery, and static SPA server for Kryptotracker."""

from __future__ import annotations

import asyncio
import io
import logging
import os
import socket
import sys
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional

import qrcode
from fastapi import Body, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend import APP_VERSION
from backend.exchange_sync import ExchangeSyncService
from backend.log_buffer import get_log_file_path, install_backend_log_handler
from backend.price_tracker import PriceTracker
from backend.savings_plans import SavingsPlanEngine
from backend.storage import StorageManager, get_base_dir

log_handler = install_backend_log_handler()
logger = logging.getLogger("Kryptotracker.server")

ACTIVE_PORT: int = 21430
RESTORE_WINDOW_CALLBACK = None


def set_active_port(port: int) -> None:
    global ACTIVE_PORT
    ACTIVE_PORT = port


def get_active_port() -> int:
    return ACTIVE_PORT


def set_restore_window_callback(cb) -> None:
    global RESTORE_WINDOW_CALLBACK
    RESTORE_WINDOW_CALLBACK = cb


def get_lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def _get_frontend_dir() -> str:
    if getattr(sys, "frozen", False):
        internal_dir = getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
        frozen_frontend = os.path.join(internal_dir, "frontend")
        if os.path.exists(frozen_frontend):
            return frozen_frontend
    return os.path.join(get_base_dir(), "dist")


# Global service instances
storage = StorageManager()
price_tracker = PriceTracker(storage)
savings_engine = SavingsPlanEngine(storage, price_tracker)
exchange_sync = ExchangeSyncService(storage, price_tracker)
connected_websockets: List[WebSocket] = []


async def broadcast_ws(payload: Dict[str, Any]) -> None:
    dead: List[WebSocket] = []
    for ws in list(connected_websockets):
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        if ws in connected_websockets:
            connected_websockets.remove(ws)


price_tracker.set_broadcast_callback(broadcast_ws)


def _start_mdns(port: int):
    try:
        from zeroconf import ServiceInfo, Zeroconf

        lan_ip = get_lan_ip()
        zc = Zeroconf()
        info = ServiceInfo(
            "_http._tcp.local.",
            "Kryptotracker._http._tcp.local.",
            addresses=[socket.inet_aton(lan_ip)],
            port=port,
            properties={"version": APP_VERSION, "path": "/"},
            server="kryptotracker.local.",
        )
        zc.register_service(info)
        logger.info(f"mDNS registriert: http://kryptotracker.local:{port}")
        return zc, info
    except Exception as e:
        logger.debug(f"mDNS nicht verfügbar: {e}")
        return None, None


@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    price_task = asyncio.create_task(price_tracker.run_loop())
    savings_task = asyncio.create_task(savings_engine.run_scheduler_loop())
    zc, zc_info = _start_mdns(get_active_port())
    try:
        yield
    finally:
        price_tracker.stop()
        savings_engine.stop()
        price_task.cancel()
        savings_task.cancel()
        if zc and zc_info:
            try:
                zc.unregister_service(zc_info)
                zc.close()
            except Exception:
                pass


app = FastAPI(title="Kryptotracker LAN Server", version=APP_VERSION, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_cache_control_headers(request, call_next):
    try:
        response = await call_next(request)
    except Exception as exc:
        logger.error("Unbehandelter API-Fehler bei %s %s: %s", request.method, request.url.path, exc, exc_info=True)
        raise
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


# --- Health, Version, Logs & Network Info ---


@app.get("/api/logs")
async def api_get_logs(level: str = "ALL", limit: int = 200):
    bounded_limit = max(1, min(limit, 500))
    return {
        "entries": log_handler.get_entries(level=level, limit=bounded_limit),
        "logFile": get_log_file_path(),
        "version": APP_VERSION,
    }


@app.delete("/api/logs")
async def api_clear_logs():
    log_handler.clear()
    logger.info("Backend-Diagnose-Log geleert.")
    return {"cleared": True}


@app.get("/api/health")
async def api_health():
    return {"status": "ok", "version": APP_VERSION, "timestamp": int(time.time())}


@app.get("/api/version")
async def api_version():
    return {"version": APP_VERSION}


@app.get("/api/restore-window")
async def api_restore_window():
    if RESTORE_WINDOW_CALLBACK:
        try:
            RESTORE_WINDOW_CALLBACK()
            return {"restored": True}
        except Exception as e:
            return {"restored": False, "error": str(e)}
    return {"restored": False}


@app.get("/api/network-info")
async def api_network_info():
    lan_ip = get_lan_ip()
    port = get_active_port()
    return {
        "local_ip": lan_ip,
        "port": port,
        "lan_url": f"http://{lan_ip}:{port}",
        "local_url": f"http://127.0.0.1:{port}",
        "localhost_url": f"http://localhost:{port}",
        "mdns_url": f"http://kryptotracker.local:{port}",
        "version": APP_VERSION,
    }


@app.get("/api/qrcode")
async def api_qrcode():
    info = await api_network_info()
    lan_url = info["lan_url"]
    try:
        from qrcode.image.svg import SvgImage

        qr = qrcode.QRCode(
            version=1,
            error_correction=qrcode.constants.ERROR_CORRECT_L,
            box_size=8,
            border=2,
            image_factory=SvgImage,
        )
        qr.add_data(lan_url)
        qr.make(fit=True)
        img = qr.make_image()
        buf = io.BytesIO()
        img.save(buf)
        buf.seek(0)
        return StreamingResponse(buf, media_type="image/svg+xml")
    except Exception:
        qr = qrcode.QRCode(
            version=1,
            error_correction=qrcode.constants.ERROR_CORRECT_L,
            box_size=8,
            border=2,
        )
        qr.add_data(lan_url)
        qr.make(fit=True)
        img = qr.make_image(fill_color="#00255e", back_color="#ffffff")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        return StreamingResponse(buf, media_type="image/png")


# --- Transactions & Settings ---


@app.get("/api/transactions")
async def api_get_transactions():
    return {"transactions": storage.get_transactions()}


@app.post("/api/transactions/bulk")
async def api_bulk_upsert_transactions(payload: Dict[str, Any] = Body(...)):
    txs = payload.get("transactions", [])
    if not isinstance(txs, list):
        raise HTTPException(status_code=400, detail="transactions muss eine Liste sein.")
    count = storage.upsert_transactions(txs)
    return {"saved": count}


@app.put("/api/transactions/{tx_id}")
async def api_update_transaction(tx_id: str, tx: Dict[str, Any] = Body(...)):
    tx["id"] = tx_id
    storage.upsert_transactions([tx])
    return {"status": "ok", "id": tx_id}


@app.delete("/api/transactions/{tx_id}")
async def api_delete_transaction(tx_id: str):
    deleted = storage.delete_transaction(tx_id)
    return {"deleted": deleted}


@app.delete("/api/transactions")
async def api_clear_transactions():
    storage.clear_transactions()
    return {"cleared": True}


@app.get("/api/settings")
async def api_get_settings():
    return {"settings": storage.get_all_settings()}


@app.put("/api/settings/{key}")
async def api_set_setting(key: str, payload: Dict[str, Any] = Body(...)):
    storage.set_setting(key, payload.get("value"))
    return {"status": "ok", "key": key}


# --- Live Prices, Watchlist & History ---


@app.get("/api/prices/live")
async def api_get_live_prices():
    if not price_tracker.latest_prices:
        await price_tracker.refresh_prices()
    return {
        "prices": price_tracker.latest_prices,
        "watchlist": price_tracker.get_watchlist(),
        "fxRates": price_tracker.fx_rates,
        "lastUpdated": price_tracker.last_updated,
        "sources": price_tracker.active_sources,
    }


@app.post("/api/prices/refresh")
async def api_refresh_prices(payload: Optional[Dict[str, Any]] = Body(default=None)):
    extra = payload.get("symbols") if isinstance(payload, dict) else None
    prices = await price_tracker.refresh_prices(extra_symbols=extra)
    return {
        "prices": prices,
        "fxRates": price_tracker.fx_rates,
        "lastUpdated": price_tracker.last_updated,
        "sources": price_tracker.active_sources,
    }


@app.get("/api/prices/history/{symbol}")
async def api_get_price_history(symbol: str, range: str = "7d"):
    history = storage.get_price_history(symbol, range_key=range)
    return {"symbol": symbol.upper(), "range": range, "points": history}


@app.post("/api/prices/history/{symbol}/backfill")
async def api_backfill_price_history(symbol: str, days: int = 365):
    added = await price_tracker.backfill_history(symbol, days=days)
    history = storage.get_price_history(symbol, range_key="1y" if days >= 90 else "30d")
    return {"symbol": symbol.upper(), "added": added, "points": history}


@app.post("/api/prices/history/batch")
async def api_get_price_history_batch(payload: Optional[Dict[str, Any]] = Body(default=None)):
    raw_symbols = payload.get("symbols") if isinstance(payload, dict) else None
    range_key = str(payload.get("range", "7d")) if isinstance(payload, dict) else "7d"
    symbols = (
        sorted({str(s).strip().upper() for s in raw_symbols if str(s).strip()})
        if isinstance(raw_symbols, list) and raw_symbols
        else price_tracker.get_tracked_symbols()
    )
    histories = {sym: storage.get_price_history(sym, range_key=range_key) for sym in symbols}
    return {"range": range_key, "histories": histories}


@app.post("/api/prices/history/backfill-batch")
async def api_backfill_price_history_batch(payload: Optional[Dict[str, Any]] = Body(default=None)):
    raw_symbols = payload.get("symbols") if isinstance(payload, dict) else None
    days = int(payload.get("days", 365)) if isinstance(payload, dict) else 365
    range_key = str(payload.get("range", "7d")) if isinstance(payload, dict) else "7d"
    symbols = (
        sorted({str(s).strip().upper() for s in raw_symbols if str(s).strip()})
        if isinstance(raw_symbols, list) and raw_symbols
        else price_tracker.get_tracked_symbols()
    )
    added = await price_tracker.backfill_symbols(symbols, days=days)
    histories = {sym: storage.get_price_history(sym, range_key=range_key) for sym in symbols}
    return {"added": added, "range": range_key, "histories": histories}


@app.get("/api/watchlist")
async def api_get_watchlist():
    return {"watchlist": price_tracker.get_watchlist()}


@app.put("/api/watchlist")
async def api_set_watchlist(payload: Dict[str, Any] = Body(...)):
    symbols = payload.get("watchlist", [])
    if not isinstance(symbols, list):
        raise HTTPException(status_code=400, detail="watchlist muss eine Liste sein.")
    updated = price_tracker.set_watchlist(symbols)
    await price_tracker.refresh_prices(extra_symbols=updated)
    return {"watchlist": updated, "prices": price_tracker.latest_prices}


# --- Savings Plans (Sparpläne / DCA) ---


class SavingsPlanPayload(BaseModel):
    name: str
    asset: str
    amount: float
    currency: str = "EUR"
    frequency: str = "monthly"
    executionDay: int = 1
    startDate: str
    endDate: Optional[str] = None
    exchange: str = "Sparplan"
    feePercent: float = 0.0
    feeFixed: float = 0.0
    active: bool = True
    autoRecordToLedger: bool = True


@app.get("/api/savings-plans")
async def api_list_savings_plans():
    return {"plans": savings_engine.list_plans_with_stats(), "fxRates": price_tracker.fx_rates}


@app.post("/api/savings-plans")
async def api_create_savings_plan(payload: SavingsPlanPayload):
    plan_data = payload.model_dump()
    plan_data["id"] = f"plan_{uuid.uuid4().hex[:10]}"
    plan_data["createdAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    saved = storage.upsert_savings_plan(plan_data)
    await price_tracker.refresh_prices([saved["asset"]])
    return {"plan": savings_engine.get_plan_with_stats(saved)}


@app.put("/api/savings-plans/{plan_id}")
async def api_update_savings_plan(plan_id: str, payload: SavingsPlanPayload):
    existing = storage.get_savings_plan(plan_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Sparplan nicht gefunden.")
    plan_data = payload.model_dump()
    plan_data["id"] = plan_id
    plan_data["createdAt"] = existing["createdAt"]
    plan_data["lastExecutedAt"] = existing.get("lastExecutedAt")
    saved = storage.upsert_savings_plan(plan_data)
    return {"plan": savings_engine.get_plan_with_stats(saved)}


@app.delete("/api/savings-plans/{plan_id}")
async def api_delete_savings_plan(plan_id: str):
    deleted = storage.delete_savings_plan(plan_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Sparplan nicht gefunden.")
    return {"deleted": True}


@app.post("/api/savings-plans/{plan_id}/execute")
async def api_execute_savings_plan(plan_id: str, body: Optional[Dict[str, Any]] = Body(default=None)):
    override_price = body.get("priceEur") if isinstance(body, dict) else None
    try:
        execution = await savings_engine.execute_plan(plan_id, override_price_eur=override_price)
        plan = storage.get_savings_plan(plan_id)
        return {
            "execution": execution,
            "plan": savings_engine.get_plan_with_stats(plan) if plan else None,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/savings-plans/{plan_id}/executions")
async def api_get_plan_executions(plan_id: str):
    return {"executions": storage.get_savings_executions(plan_id)}


# --- Free Read-Only Exchange API Sync ---


@app.get("/api/exchanges")
async def api_list_exchanges():
    return exchange_sync.list_exchanges()


@app.put("/api/exchanges/{exchange_id}/config")
async def api_save_exchange_config(exchange_id: str, body: Dict[str, Any] = Body(...)):
    try:
        return exchange_sync.save_config(exchange_id, body)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.delete("/api/exchanges/{exchange_id}/config")
async def api_delete_exchange_config(exchange_id: str):
    return exchange_sync.delete_config(exchange_id)


@app.post("/api/exchanges/{exchange_id}/test")
async def api_test_exchange(exchange_id: str):
    try:
        return await exchange_sync.test_connection(exchange_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Verbindungstest fehlgeschlagen: {e}")


@app.post("/api/exchanges/{exchange_id}/sync")
async def api_sync_exchange(exchange_id: str):
    try:
        return await exchange_sync.sync_exchange(exchange_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Synchronisation fehlgeschlagen: {e}")


@app.post("/api/exchanges/sync-all")
async def api_sync_all_exchanges():
    return await exchange_sync.sync_all_configured()


# --- WebSocket Live Stream ---


@app.websocket("/ws/live")
async def websocket_live(websocket: WebSocket):
    await websocket.accept()
    connected_websockets.append(websocket)
    try:
        await websocket.send_json(
            {
                "type": "init",
                "prices": price_tracker.latest_prices,
                "fxRates": price_tracker.fx_rates,
                "lastUpdated": price_tracker.last_updated,
                "sources": price_tracker.active_sources,
            }
        )
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        if websocket in connected_websockets:
            connected_websockets.remove(websocket)
    except Exception:
        if websocket in connected_websockets:
            connected_websockets.remove(websocket)


# --- Static SPA Serving ---

frontend_dir = _get_frontend_dir()
assets_sub = os.path.join(frontend_dir, "assets")
if os.path.exists(assets_sub):
    app.mount("/assets", StaticFiles(directory=assets_sub), name="assets")


@app.get("/sw.js")
async def serve_service_worker():
    sw_file = os.path.join(frontend_dir, "sw.js")
    if os.path.exists(sw_file):
        return FileResponse(
            sw_file,
            media_type="application/javascript",
            headers={"Service-Worker-Allowed": "/", "Cache-Control": "no-cache"},
        )
    raise HTTPException(status_code=404, detail="sw.js not found")


@app.get("/manifest.json")
async def serve_manifest():
    manifest_file = os.path.join(frontend_dir, "manifest.json")
    if os.path.exists(manifest_file):
        return FileResponse(manifest_file, media_type="application/manifest+json")
    raise HTTPException(status_code=404, detail="manifest.json not found")


@app.get("/manifest-light.json")
async def serve_manifest_light():
    manifest_file = os.path.join(frontend_dir, "manifest-light.json")
    if os.path.exists(manifest_file):
        return FileResponse(manifest_file, media_type="application/manifest+json")
    raise HTTPException(status_code=404, detail="manifest-light.json not found")


@app.get("/{full_path:path}", response_class=HTMLResponse)
async def serve_spa(full_path: str):
    if full_path.startswith("api/") or full_path.startswith("ws/"):
        raise HTTPException(status_code=404, detail="Not found")
    candidate = os.path.join(frontend_dir, full_path)
    if full_path and os.path.isfile(candidate):
        return FileResponse(candidate)
    index_file = os.path.join(frontend_dir, "index.html")
    if os.path.exists(index_file):
        with open(index_file, "r", encoding="utf-8") as f:
            return HTMLResponse(
                content=f.read(),
                headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
            )
    return HTMLResponse("<h1>Kryptotracker LAN Server</h1><p>Frontend build (dist/) noch nicht vorhanden.</p>")
