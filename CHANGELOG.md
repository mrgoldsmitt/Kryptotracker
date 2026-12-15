# Changelog

## v2.0.0 (2026-12-15)
- **Native Windows-App & LAN-Server:** Eigenständige Windows-Anwendung (PyWebView + System-Tray + PyInstaller + Inno Setup) mit lokalem FastAPI/Uvicorn-Server auf Port `21430`, mDNS (`kryptotracker.local`) und QR-Code-Zugriff für Smartphone/Tablet im WLAN.
- **Zentrale SQLite-Datenbank:** Alle Transaktionen, Einstellungen, Kurshistorie und Sparpläne werden lokal in `data/kryptotracker.db` gespeichert (inkl. automatischer Einmal-Migration bestehender Browser-IndexedDB-Daten).
- **Live-Kurstracking & Kurshistorie:** Kostenlose Multi-Provider-Abfrage (FreeCryptoAPI, Binance Public API, CryptoCompare, CoinGecko, EZB-Wechselkurse via Frankfurter.app), WebSocket-Live-Stream (`/ws/live`), interaktiver Verlaufschart (24H bis ALLE), 365-Tage-Backfill und CSV-Export.
- **Krypto-Sparpläne (DCA):** Wiederkehrende Sparpläne in EUR, USD, CHF oder GBP (täglich, wöchentlich, 14-tägig, monatlich, vierteljährlich), Gebührenberechnung, automatische Verbuchung als `BUY`-Transaktion ins Steuer-Ledger und Rendite-Auswertung.
- **Deutsches Steuerrecht 2025/2026:** Exakte Kalendertag-Haltefrist (§ 23 EStG, § 188 BGB inkl. Schaltjahre & 29.02.), Wallet-bezogenes FIFO & Gesamt-FIFO (BMF-Schreiben 06.03.2025), steuerneutrale Transfers ohne Lot-Verlust, Staking-/Airdrop-Einzelaufstellung im PDF & Excel-Export.
- **Lerntoolbox-Design:** 5 umschaltbare Themes (`WebUntis-Stil`, `Hell`, `Dunkel`, `Graustufen`, `Dunkelgrau`).
