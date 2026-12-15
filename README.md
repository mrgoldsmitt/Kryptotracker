# Kryptotracker – Native Windows-App, LAN-Server, Live-Kurse, Sparpläne & Krypto-Steuer (§ 23 EStG)

Kryptotracker ist eine **100 % lokale Windows-Desktop-Anwendung** mit integriertem **LAN-Webserver** (FastAPI + SQLite + WebSockets + PyWebView). Alle Transaktionen, Kurshistorien, Sparpläne und Steuerberechnungen bleiben vollständig auf deinem eigenen Rechner – und sind gleichzeitig über das lokale Netzwerk (inkl. QR-Code & `kryptotracker.local`) von Smartphone oder Tablet abrufbar.

## Hauptfunktionen

- **Deutsches Krypto-Steuerrecht (Stand 2025/2026):**
  - Exakte 1-Jahres-Haltefrist nach Kalendertagen (§ 23 Abs. 1 Satz 1 Nr. 2 EStG i.V.m. § 188 Abs. 2/3 BGB inkl. Schaltjahre & 29.02.).
  - Wahlweise **Gesamt-FIFO** oder **Wallet-bezogenes FIFO** gemäß BMF-Schreiben vom 06.03.2025.
  - Steuerneutrale interne Transfers (`TRANSFER_OUT` / `TRANSFER_IN`) ohne Verlust von Anschaffungsdatum und -kosten.
  - Separate Erfassung von Staking & Airdrops (§ 22 Nr. 3 EStG, Freigrenze €256) sowie Freigrenze €1.000 (§ 23 EStG ab 2024).
  - PDF-/Druck-Steuerbericht und Excel-Export (`.xlsx`) mit Zusammenfassung, Veräußerungen, Sonstigen Einkünften und Jahresendbeständen.
- **Live-Kurstracking & Kurshistorie (kostenlose Quellen):**
  - Multi-Provider-Kaskade: **FreeCryptoAPI** (optionaler kostenloser Key), **Binance Public API**, **CryptoCompare**, **CoinGecko** sowie **EZB-Wechselkurse** via Frankfurter.app.
  - WebSocket-Live-Stream (`/ws/live`), lokale SQLite-Kurshistorie, 365-Tage-Backfill, interaktiver Chart (`24H`, `7T`, `30T`, `90T`, `1J`, `ALLE`) und CSV-Export.
- **Krypto-Sparpläne (DCA):**
  - Sparpläne in **EUR, USD, CHF oder GBP** (`täglich`, `wöchentlich`, `14-tägig`, `monatlich`, `vierteljährlich`) inkl. Gebühren und automatischer Buchung ins Steuer-Ledger.
- **Native Windows-App & LAN-Zugriff:**
  - Läuft wahlweise im nativen Desktop-Fenster (WebView2), lautlos im System-Tray (`--headless`) oder im Browser (`--browser`) auf Port `21430`.
  - Design im **Lerntoolbox-Stil** mit 5 umschaltbaren Themes (`WebUntis-Stil`, `Hell`, `Dunkel`, `Graustufen`, `Dunkelgrau`).

## Schnellstart (Windows)

- **Direkt starten:** `Run_Kryptotracker.bat` (richtet `.venv` automatisch ein und startet App + LAN-Server)
- **Hintergrunddienst (System-Tray):** `Start_Hintergrunddienst.vbs`
- **Firewall für WLAN-Zugriff freigeben:** `Freigabe_Firewall.bat` (öffnet TCP Port `21430`)
- **Standalone EXE & Setup-Installer bauen:** `Build_Installer.bat`

## Entwicklung & Tests

```bash
# Frontend-Tests & Build
npm test
npm run build

# Backend-Tests
.venv\Scripts\pytest.exe
```
