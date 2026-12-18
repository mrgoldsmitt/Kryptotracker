# Changelog

## v2.4.2 (2026-12-18)
- **Aktualisieren-Button im Kopfbereich (`src/App.tsx`, `src/index.css`):**
  - Kompakter `RefreshCw`-Icon-Button im rechten Kopfbereich (Desktop & Mobil) zum einmaligen Neuladen von Seite und Daten (`window.location.reload()` inkl. Spin-Feedback).
  - `.lt-btn-secondary` um `:active:not(:disabled)` (`scale: 0.97`) und `:focus-visible`-Kontur (`CanvasText`) ergänzt.

## v2.4.1 (2026-12-18)
- **Neues PWA-Icon, Favicon & Windows-Icon (`public/favicon.svg`, `public/icon-*.png`, `assets/kryptotracker_icon.ico`):**
  - Echtes Bitcoin-SVG-Symbol in schlichtem Schwarz-Weiß (schwarzer Hintergrund / weißes `₿`-Symbol, bzw. Light-Variante invers) für Favicon, PWA-Manifest, App-Header und Windows-EXE/Installer.
- **Echte Krypto-SVG-Symbole (`public/crypto-icons/*.svg`, `src/components/CryptoIcon.tsx`):**
  - 72 echte SVG-Dateien für alle in der App verwendeten Kryptowährungen, Stablecoins und Token-Aliase (u. a. BTC, ETH, SOL, SUI, ADA, DOT, XRP, DOGE, AVAX, LINK, POL/MATIC, ATOM, LTC, UNI, ALGO, XLM, VET, FIL, ICP, NEAR, HBAR, USDC, USDT, BNB, RNDR, CELO, GRT u. v. m.).
  - Einheitliche `CryptoIcon`-Komponente (mit automatischem Fallback-Badge für unbekannte Token) in `LiveMarketTracker`, `PortfolioOverview` und `LedgerTable` integriert.

## v2.4.0 (2026-12-18)
- **Mobiles Theme-Dropdown (`src/App.tsx`, `src/index.css`):**
  - Theme-Liste wird per `createPortal(..., document.body)` (`fixed z-[9999]`) mit dynamischer Positionierung gerendert und `overflow-x: clip` am mobilen `.lt-header` entfernt, sodass das Menü auf Smartphones nicht mehr hinter der Navigationsleiste bzw. den Kacheln verschwindet.
- **Gewinn-/Verlust-Verlaufsgrafik (`src/utils/portfolioUtils.ts`, `PortfolioHistoryCard.tsx`, `LiveMarketTracker.tsx`):**
  - `buildPortfolioHistorySeries` berechnet zu jedem historischen Zeitpunkt nun zusätzlich FIFO-Einstandswert (`costBasisEur`), `pnlEur` und `pnlPct` (inkl. steuerneutraler Transfers & Teilverkäufe).
  - Neuer Umschalter **Vermögen | Gewinn/Verlust** in beiden Verlaufscharts inkl. `0 €`-Nulllinie, negativer Y-Achsen-Skalierung, Hover-Details (GuV, Wert, Einstand) und erweitertem CSV-Export.

## v2.3.5 (2026-12-17)
- **Live-Portfolio-Verlauf (Wochenskala & Zeitachse):**
  - `buildPortfolioHistorySeries` und `buildPortfolioChartGeometry` (`src/utils/portfolioUtils.ts`) bauen die `ALLE`-Gesamtansicht nun auf eine echte Wochenskala (`KW XX/JJ`) um und positionieren alle Datenpunkte streng zeitproportional statt nach Array-Index.
  - Zeit-basiertes Downsampling in `backend/storage.py` (`get_price_history`) und `portfolioUtils.ts` verhindert, dass dichte 60-Sekunden-Live-Polls ältere Zeiträume (z. B. 2024) zusammendrücken.
  - `PortfolioHistoryCard` lädt fehlende historische Kurse (z. B. für `1J` / `ALLE`) nun ebenfalls automatisch per Backfill nach.
- **Exaktes Chart-Hover (`PortfolioHistoryCard.tsx`, `LiveMarketTracker.tsx`):**
  - Responsive 1:1-SVG-Größenmessung per `ResizeObserver` sowie exakte Pointer-zu-SVG-Umrechnung (`getScreenCTM().inverse()` mit `meet`-Fallback) beheben den seitlichen Versatz zwischen Mauszeiger, markiertem Punkt und angezeigtem Kurs.

## v2.3.4 (2026-12-16)
- **Rechte Seitenleiste (Drawer) & PWA-Wischgeste:**
  - Seitenleiste nutzt nun natives Scroll-Snap + scroll-gesteuerten Backdrop (`IntersectionObserver` + `animation-timeline: scroll()`), sodass sie exakt vom rechten Bildschirmrand nach links reinwischt (ohne Aufpoppen/Springen) und in der PWA per Wischgeste vom rechten Rand geöffnet bzw. per Fingerzug geschlossen werden kann.
- **Ledger-Spaltensortierung:**
  - Alle Datenspalten im Ledger (Datum & Uhrzeit, Börse/Wallet, Typ, Asset, Menge, Wert in EUR, Gebühr EUR) lassen sich per Klick auf die Spaltenköpfe auf- und absteigend sortieren; in der mobilen Ansicht steht eine kompakte Sortierleiste bereit.

## v2.3.3 (2026-12-15)
- **Smartphone-Ansicht & Dashboard-Feinschliff:**
  - Kopfbereich & Hauptinhalt strikt auf `100vw` ohne horizontales Überlaufen angepasst (Desktop-only Buttons im Header auf Mobilgeräten ausgeblendet).
  - Mobile Bereichsüberschrift in der blauen Leiste in Weiß (`var(--nav-text)`) dargestellt.
  - Großes Steuerhinweis-Banner im Dashboard durch ein kompaktes, aufklappbares `i`-Icon direkt an der „Portfolio-Gesamtwert“-Karte ersetzt.

## v2.3.2 (2026-12-15)
- **Hotfix (`src/index.css`):** `@media (min-width: 640px)` für `.kt-mobile-dock` ergänzt, damit das mobile Bottom-Dock auf Desktop-Bildschirmen strikt ausgeblendet bleibt.

## v2.3.1 (2026-12-15)
- **Hotfix (`src/components/Dashboard.tsx`):** React-Hook-Reihenfolge-Fehler (`useMemo` nach frühem Return im Ladezustand) behoben, der beim Wechsel vom Lade-Spinner zum Dashboard eine weiße Seite verursachte.

## v2.3.0 (2026-12-15)
- **Dashboard & Globale Filter:** Live-Portfolio-Verlaufsgrafik direkt über dem Haltefrist-Abschnitt im Dashboard eingebettet; globale Filter (z. B. `< 10 €` ausblenden, Börsenauswahl) greifen in allen Tools (Dashboard, Live-Portfolio, Portfolio, Ledger, Steuer-Export-Bestandsliste).
- **Mobiles Floating-Dock (BitAxeTool-Stil):** Schwebende Bottom-Button-Leiste auf Smartphones für schnellen Tool-Wechsel.
- **Standard-Steuerjahr & Theme:** Steuerjahr initial immer auf aktuellem Kalenderjahr; Theme „WebUntis-Stil“ in „Hell (FLB-Blau)“ umbenannt.
- **Bereinigung:** Sparpläne-Tool vollständig aus Frontend und Backend entfernt.

## v2.2.2 (2026-12-15)
- **Bitvavo & Bitpanda API-Sync-Fixes (`backend/exchange_sync.py`):**
  - Bitvavo `/v2/account/history` setzt nun standardmäßig `fromDate=2020-01-01`, um die vollständige Historie statt nur der letzten 24h abzurufen.
  - Bitpanda Public API v1 (`/v1/operations`) parst nun das verschachtelte `transactions`-Leg-Schema inkl. `/v1/assets`-UUID-Auflösung (Sparpläne, Käufe, Verkäufe, Swaps, Staking-Rewards, Airdrops; interne `stake`- und `margin_trading`-Buchungen werden sauber ausgefiltert).
  - Deduplizierung erkennt exakte CET/CEST-1h/2h-Offsets zwischen alten CSV-Importen und API-UTC-Zeitstempeln.

## v2.2.1 (2026-12-15)
- **Automatischer Börsen-Serverzeit-Abgleich (`backend/exchange_sync.py`):** Bitvavo (`/v2/time`), Binance (`/api/v3/time`) und Coinbase (`/v2/time`) ermitteln automatisch den Zeitversatz zur lokalen PC-Uhr; zusätzlich `Bitvavo-Access-Window` auf `60000 ms` und Binance `recvWindow` auf `30000 ms` erhöht.

## v2.2.0 (2026-12-15)
- **Kostenlose Read-Only Börsen-APIs (`backend/exchange_sync.py`, Tab „Börsen-API Sync“):**
  - **Bitvavo:** Offizielle API v2 (`GET /v2/account/history`, HMAC-SHA256) für Käufe, Verkäufe, Staking, Ein- und Auszahlungen.
  - **Bitpanda:** Offizielle Public API v1 (`GET /v1/operations`, `x-api-key`) inkl. automatischem Legacy-Fallback.
  - **Coinbase:** Kostenlose CDP API-Keys (`View` / Read-Only, ECDSA ES256 JWT) über `/v2/accounts` & `/transactions` inkl. EUR-Umrechnung.
  - **Binance:** Offizielle Spot-/Capital-/Convert-API v3 (HMAC-SHA256) für Deposits, Withdrawals, Convert-Swaps und Spot-Trades.
  - **Sicherheit & Deduplizierung:** Zugangsdaten werden ausschließlich lokal gespeichert (nie im Klartext zurückgegeben) und beim Sync automatisch gegen bereits importierte CSV-Daten dedupliziert.

## v2.1.2 (2026-12-15)
- **Schnittstellen-Härtung & Dublettenschutz:**
  - **Anycoin Direct:** EN/NL-Header-Unterstützung, saubere `VaultTransfer`-Richtungserkennung (`Funds source` → `Funds destination` als `TRANSFER_OUT`/`TRANSFER_IN`) sowie korrekte Ausgangs-Assets im Fallback.
  - **Ledger Live:** Reine Gebühren-Operationen (`FEES`, `DELEGATE`, `VOTE` mit `Amount == Fees`) werden als `FEE` statt `TRANSFER_IN` erfasst; Coin-Gebühren werden über den Gegenwert in EUR umgerechnet.
  - **Bitpanda:** Anführungszeichen um den Benutzernamen in den CSV-Metadaten werden entfernt.
  - **CSV-Re-Import:** Inhaltliche Deduplizierung im Import-Handler verhindert Duplikate bei verschobenen CSV-Zeilenindizes.

## v2.1.1 (2026-12-15)
- **Windows System-Tray-Modus (Feedbackhub-Stil):** `Kryptotracker.exe` läuft nun standardmäßig dauerhaft im Windows-System-Tray (nativer 64-Bit-Win32-Tray mit `Shell_NotifyIconW`, automatischer Explorer-Neustart-Wiederherstellung, eigenem Kryptotracker-Icon, Browser-Öffnung per Klick sowie Kontextmenü zum Öffnen, LAN-URL kopieren, Kurse aktualisieren und Beenden; `--headless` für stillen Autostart, `--window` optional für natives WebView2-Fenster).

## v2.1.0 (2026-12-15)
- **Live-Portfolio im CoinMarketCap-Stil:** Statt einzelner Watchlist-Coins zeigt der Bereich „Live-Portfolio“ nun den Echtzeit-Gesamtwert des eigenen Portfolios (inkl. 24h-Veränderung, FIFO-Einstandswert & Gesamt-GuV) sowie einen interaktiven historischen Portfolio-Verlaufschart (`24H` bis `ALLE` / bis zu 2000 Tage).
- **Portfolio-Coins & Sparklines:** Aufgeschlüsselte Tabelle aller im Portfolio vorhandenen Coins mit Mini-Verlaufskurve (Sparkline), Börsen-/Wallet-Aufschlüsselung und aufklappbarem historischen Einzelcoin-Chart inkl. CSV-Export.
- **Rechte Filter-Seitenleiste (Burgermenü):** Frei einstellbare Filter für Mindestwert (Standard `< 10 €` ausblenden, Schnellwahl + eigener EUR-Betrag), Börsen/Wallets, Suche, 24h-Trend, GuV und Sortierung – persistent gespeichert.
- **Versionierung, Changelog & Diagnose-Log:** Versionsanzeige mit Changelog-Modal sowie zentrales Frontend- & Backend-Fehlerlog zur schnellen Fehleranalyse am unteren Ende der Seitenleiste.

## v2.0.0 (2026-12-15)
- **Native Windows-App & LAN-Server:** Eigenständige Windows-Anwendung (PyWebView + System-Tray + PyInstaller + Inno Setup) mit lokalem FastAPI/Uvicorn-Server auf Port `21430`, mDNS (`kryptotracker.local`) und QR-Code-Zugriff für Smartphone/Tablet im WLAN.
- **Zentrale SQLite-Datenbank:** Alle Transaktionen, Einstellungen, Kurshistorie und Sparpläne werden lokal in `data/kryptotracker.db` gespeichert (inkl. automatischer Einmal-Migration bestehender Browser-IndexedDB-Daten).
- **Live-Kurstracking & Kurshistorie:** Kostenlose Multi-Provider-Abfrage (FreeCryptoAPI, Binance Public API, CryptoCompare, CoinGecko, EZB-Wechselkurse via Frankfurter.app), WebSocket-Live-Stream (`/ws/live`), interaktiver Verlaufschart (24H bis ALLE), 365-Tage-Backfill und CSV-Export.
- **Krypto-Sparpläne (DCA):** Wiederkehrende Sparpläne in EUR, USD, CHF oder GBP (täglich, wöchentlich, 14-tägig, monatlich, vierteljährlich), Gebührenberechnung, automatische Verbuchung als `BUY`-Transaktion ins Steuer-Ledger und Rendite-Auswertung.
- **Deutsches Steuerrecht 2025/2026:** Exakte Kalendertag-Haltefrist (§ 23 EStG, § 188 BGB inkl. Schaltjahre & 29.02.), Wallet-bezogenes FIFO & Gesamt-FIFO (BMF-Schreiben 06.03.2025), steuerneutrale Transfers ohne Lot-Verlust, Staking-/Airdrop-Einzelaufstellung im PDF & Excel-Export.
- **Lerntoolbox-Design:** 5 umschaltbare Themes (`WebUntis-Stil`, `Hell`, `Dunkel`, `Graustufen`, `Dunkelgrau`).
