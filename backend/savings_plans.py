"""Recurring crypto savings plan (Sparplan / DCA) engine and scheduler."""

from __future__ import annotations

import asyncio
import calendar
import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from backend.price_tracker import PriceTracker
from backend.storage import StorageManager

logger = logging.getLogger("Kryptotracker.savings")

FREQUENCY_MONTHLY_FACTOR: Dict[str, float] = {
    "daily": 30.4375,
    "weekly": 52.0 / 12.0,
    "biweekly": 26.0 / 12.0,
    "monthly": 1.0,
    "quarterly": 1.0 / 3.0,
}


def _parse_iso_date(val: Optional[str]) -> Optional[date]:
    if not val:
        return None
    try:
        return date.fromisoformat(val[:10])
    except ValueError:
        return None


def _add_months(d: date, months: int, target_day: int) -> date:
    total_months = (d.month - 1) + months
    year = d.year + total_months // 12
    month = (total_months % 12) + 1
    max_day = calendar.monthrange(year, month)[1]
    day = min(max(1, target_day), max_day)
    return date(year, month, day)


def compute_next_execution_date(plan: Dict[str, Any], from_date: Optional[date] = None) -> Optional[date]:
    """Compute the next scheduled execution date for a savings plan."""
    if not plan.get("active", True):
        return None

    today = from_date or datetime.now(timezone.utc).date()
    start = _parse_iso_date(plan.get("startDate")) or today
    end = _parse_iso_date(plan.get("endDate"))
    last_exec = _parse_iso_date(plan.get("lastExecutedAt"))
    freq = str(plan.get("frequency", "monthly")).lower()
    exec_day = int(plan.get("executionDay", 1) or 1)

    if last_exec:
        if freq == "daily":
            nxt = last_exec + timedelta(days=1)
        elif freq == "weekly":
            nxt = last_exec + timedelta(days=7)
        elif freq == "biweekly":
            nxt = last_exec + timedelta(days=14)
        elif freq == "quarterly":
            nxt = _add_months(last_exec, 3, exec_day)
        else:
            nxt = _add_months(last_exec, 1, exec_day)
    else:
        if freq in ("monthly", "quarterly"):
            max_d = calendar.monthrange(start.year, start.month)[1]
            candidate = date(start.year, start.month, min(max(1, exec_day), max_d))
            if candidate < start:
                step = 3 if freq == "quarterly" else 1
                candidate = _add_months(candidate, step, exec_day)
            nxt = candidate
        elif freq in ("weekly", "biweekly"):
            # executionDay 1..7 (Monday=1 .. Sunday=7)
            target_wd = (exec_day - 1) % 7
            delta = (target_wd - start.weekday()) % 7
            nxt = start + timedelta(days=delta)
        else:
            nxt = start

    if end and nxt > end:
        return None
    return nxt


def compute_upcoming_dates(plan: Dict[str, Any], count: int = 3) -> List[str]:
    """Return ISO dates for the next `count` scheduled executions."""
    out: List[str] = []
    sim_plan = dict(plan)
    for _ in range(count):
        nxt = compute_next_execution_date(sim_plan)
        if not nxt:
            break
        out.append(nxt.isoformat())
        sim_plan["lastExecutedAt"] = nxt.isoformat()
    return out


class SavingsPlanEngine:
    """Manages savings plans, executes DCA orders, and syncs to the tax ledger."""

    def __init__(self, storage: StorageManager, price_tracker: PriceTracker):
        self.storage = storage
        self.price_tracker = price_tracker
        self._running = False

    async def execute_plan(
        self, plan_id: str, override_price_eur: Optional[float] = None
    ) -> Dict[str, Any]:
        plan = self.storage.get_savings_plan(plan_id)
        if not plan:
            raise ValueError(f"Sparplan {plan_id} nicht gefunden.")

        asset = str(plan["asset"]).strip().upper()
        currency = str(plan.get("currency", "EUR")).strip().upper()
        fiat_amount = float(plan["amount"])

        # Refresh FX & live price if needed
        await self.price_tracker.refresh_fx_rates()
        fx_to_eur = self.price_tracker.convert_to_eur_rate(currency)
        eur_gross = fiat_amount * fx_to_eur

        fee_percent = float(plan.get("feePercent", 0) or 0)
        fee_fixed = float(plan.get("feeFixed", 0) or 0)
        fee_eur = round((eur_gross * (fee_percent / 100.0)) + (fee_fixed * fx_to_eur), 4)
        eur_net = max(0.0, eur_gross - fee_eur)

        asset_price_eur = override_price_eur
        if not asset_price_eur or asset_price_eur <= 0:
            if asset not in self.price_tracker.latest_prices or self.price_tracker.latest_prices[asset].get("eur", 0) <= 0:
                await self.price_tracker.refresh_prices([asset])
            asset_price_eur = float(self.price_tracker.latest_prices.get(asset, {}).get("eur", 0) or 0)

        if asset_price_eur <= 0:
            raise ValueError(f"Kein aktueller EUR-Kurs für {asset} verfügbar.")

        asset_amount = eur_net / asset_price_eur
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        exec_id = f"exec_{uuid.uuid4().hex[:12]}"
        tx_id: Optional[str] = None

        if plan.get("autoRecordToLedger", True):
            tx_id = f"dca_{plan_id}_{int(datetime.now(timezone.utc).timestamp())}_{uuid.uuid4().hex[:4]}"
            self.storage.upsert_transactions(
                [
                    {
                        "id": tx_id,
                        "timestamp": now_iso,
                        "type": "BUY",
                        "asset": asset,
                        "amount": asset_amount,
                        "priceEur": round(eur_net, 2),
                        "feeEur": round(fee_eur, 2),
                        "exchange": plan.get("exchange") or "Sparplan",
                        "notes": f"Sparplan '{plan['name']}': {fiat_amount:.2f} {currency} @ €{asset_price_eur:.2f}/{asset}",
                    }
                ]
            )

        execution = {
            "id": exec_id,
            "planId": plan_id,
            "executedAt": now_iso,
            "fiatAmount": fiat_amount,
            "currency": currency,
            "fxRateToEur": fx_to_eur,
            "eurAmount": round(eur_gross, 2),
            "feeEur": round(fee_eur, 2),
            "asset": asset,
            "assetPriceEur": asset_price_eur,
            "assetAmount": asset_amount,
            "txId": tx_id,
        }
        self.storage.add_savings_execution(execution)
        return execution

    def get_plan_with_stats(self, plan: Dict[str, Any]) -> Dict[str, Any]:
        executions = self.storage.get_savings_executions(plan["id"])
        total_invested_eur = sum(e["eurAmount"] for e in executions)
        total_fees_eur = sum(e["feeEur"] for e in executions)
        total_asset_amount = sum(e["assetAmount"] for e in executions)
        avg_buy_price_eur = (
            (total_invested_eur - total_fees_eur) / total_asset_amount
            if total_asset_amount > 0
            else 0.0
        )

        asset = plan["asset"].upper()
        current_price_eur = float(self.price_tracker.latest_prices.get(asset, {}).get("eur", 0) or 0)
        current_value_eur = total_asset_amount * current_price_eur
        pnl_eur = current_value_eur - total_invested_eur if total_invested_eur > 0 else 0.0
        pnl_percent = (pnl_eur / total_invested_eur) * 100.0 if total_invested_eur > 0 else 0.0

        fx_rate = self.price_tracker.convert_to_eur_rate(plan.get("currency", "EUR"))
        freq = str(plan.get("frequency", "monthly")).lower()
        monthly_eur = float(plan["amount"]) * fx_rate * FREQUENCY_MONTHLY_FACTOR.get(freq, 1.0)

        next_exec = compute_next_execution_date(plan)
        return {
            **plan,
            "stats": {
                "executionCount": len(executions),
                "totalInvestedEur": round(total_invested_eur, 2),
                "totalFeesEur": round(total_fees_eur, 2),
                "totalAssetAmount": total_asset_amount,
                "avgBuyPriceEur": round(avg_buy_price_eur, 2),
                "currentPriceEur": current_price_eur,
                "currentValueEur": round(current_value_eur, 2),
                "pnlEur": round(pnl_eur, 2),
                "pnlPercent": round(pnl_percent, 2),
                "monthlyEquivalentEur": round(monthly_eur, 2),
                "nextExecutionDate": next_exec.isoformat() if next_exec else None,
                "upcomingDates": compute_upcoming_dates(plan, 3),
            },
        }

    def list_plans_with_stats(self) -> List[Dict[str, Any]]:
        return [self.get_plan_with_stats(p) for p in self.storage.get_savings_plans()]

    async def check_due_plans(self) -> List[Dict[str, Any]]:
        """Execute any active savings plans whose scheduled date is today or earlier."""
        today = datetime.now(timezone.utc).date()
        executed: List[Dict[str, Any]] = []
        for plan in self.storage.get_savings_plans():
            if not plan.get("active", True) or not plan.get("autoRecordToLedger", True):
                continue
            nxt = compute_next_execution_date(plan, from_date=today)
            if nxt and nxt <= today:
                try:
                    res = await self.execute_plan(plan["id"])
                    executed.append(res)
                    logger.info(
                        f"Sparplan '{plan['name']}' automatisch ausgeführt: {res['assetAmount']:.6f} {res['asset']}"
                    )
                except Exception as e:
                    logger.warning(f"Automatische Sparplan-Ausführung fehlgeschlagen ({plan['id']}): {e}")
        return executed

    async def run_scheduler_loop(self) -> None:
        self._running = True
        await asyncio.sleep(5)
        while self._running:
            try:
                await self.check_due_plans()
            except Exception as e:
                logger.warning(f"Sparplan-Scheduler Fehler: {e}")
            await asyncio.sleep(900)  # Check every 15 minutes

    def stop(self) -> None:
        self._running = False
