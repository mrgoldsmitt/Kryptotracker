export const APP_VERSION = '2.4.2';

export interface ChangelogRelease {
  version: string;
  date: string; // YYYY-MM-DD
  title: string;
  highlights: string[];
}

export const APP_CHANGELOG: ChangelogRelease[] = [
  {
    version: '2.4.2',
    date: '2026-12-18',
    title: 'Aktualisieren-Button im Kopfbereich',
    highlights: [
      'Neuer kompakter Aktualisieren-Button (RefreshCw-Icon) im rechten Kopfbereich (Desktop & Mobil), um Seite und Daten (Transaktionen, Einstellungen & Kurse) mit einem Klick komplett neu zu laden.',
      'Verbessertes visuelles Druck- und Tastaturfokus-Feedback (.lt-btn-secondary :active & :focus-visible) für Header- und Steuerungsbuttons.',
    ],
  },
  {
    version: '2.4.1',
    date: '2026-12-18',
    title: 'Schwarz-Weiß-Bitcoin-Icon (PWA & Favicon) & echte Krypto-SVGs',
    highlights: [
      'Neues Schwarz-Weiß-Bitcoin-Favicon (public/favicon.svg), PWA-Icons (Dark/Light 192px & 512px) sowie Windows-App-Icon (assets/kryptotracker_icon.ico) mit echtem Bitcoin-SVG-Symbol.',
      '72 echte SVG-Symbole für alle unterstützten Kryptowährungen & Token-Aliase unter public/crypto-icons/*.svg hinterlegt und über die neue CryptoIcon-Komponente in Live-Portfolio, Portfolio-Übersicht und Ledger integriert.',
    ],
  },
  {
    version: '2.4.0',
    date: '2026-12-18',
    title: 'Mobiles Theme-Menü über Kacheln & Gewinn/Verlust-Verlaufsgrafik',
    highlights: [
      'Mobiles Design-Menü (Theme-Liste) wird per React-Portal direkt in document.body mit festem Viewport-Offset und z-index über allen Kacheln und der Navigationsleiste gerendert (inkl. Entfernen des abschneidenden overflow-x: clip im mobilen Header).',
      'Live-Portfolio-Verlauf (Dashboard-Widget & Live-Portfolio-Tab) bietet jetzt einen Umschalter zwischen „Vermögen“ und „Gewinn/Verlust“ (historische GuV in EUR & % inkl. 0-EUR-Nulllinie, FIFO-Einstandswert-Verlauf und erweitertem CSV-Export).',
    ],
  },
  {
    version: '2.3.5',
    date: '2026-12-17',
    title: 'Wochenskala im Live-Portfolio-Verlauf & exaktes Chart-Hover',
    highlights: [
      'Zeitproportionale X-Achse in allen Verlaufscharts plus echte Wochenskala (KW XX/JJ) in der Gesamtansicht (ALLE), damit frühe Zeiträume (z. B. 2024) nicht mehr durch dichte aktuelle Live-Kurse zusammengedrückt werden.',
      'Zeit-basiertes Downsampling im Backend verhindert, dass 60-Sekunden-Live-Daten ältere Kurshistorien verdrängen; Auto-Backfill ergänzt fehlende Historien jetzt auch direkt im Dashboard-Widget.',
      'Hover-Punkt und angezeigter Kurs liegen dank exakter SVG-Koordinatenumrechnung (getScreenCTM) und responsiver 1:1-ViewBox-Größe auf Desktop und Mobilgeräten exakt unter dem Mauszeiger.',
    ],
  },
  {
    version: '2.3.4',
    date: '2026-12-16',
    title: 'Smoothe Seitenleiste vom rechten Rand & Ledger-Spaltensortierung',
    highlights: [
      'Filter-Seitenleiste wischt nun über natives Scroll-Snap sauber vom rechten Bildschirmrand nach links rein und unterstützt in der PWA eine smoothe Finger-Wischgeste (rechts nach links zum Öffnen, links nach rechts zum Schließen).',
      'Alle Datenspalten im Ledger (Datum, Börse/Wallet, Typ, Asset, Menge, Wert in EUR, Gebühr EUR) sind jetzt direkt über die Spaltenköpfe auf- und absteigend sortierbar (inkl. Sortierleiste in der Smartphone-Ansicht).',
    ],
  },
  {
    version: '2.3.3',
    date: '2026-12-15',
    title: 'Saubere Smartphone-Ansicht & aufklappbarer Steuerhinweis im Dashboard',
    highlights: [
      'Kompakter, exakt auf Smartphone-Breite zugeschnittener Kopfbereich ohne horizontales Überlaufen (strict 100vw Viewport-Containment).',
      'Mobile Bereichsüberschrift in der Navigationsleiste nutzt nun Weiß (var(--nav-text)) statt Schwarz auf blauem Hintergrund.',
      'Großes Steuerhinweis-Banner im Dashboard entfernt und als kompaktes aufklappbares „i“-Symbol direkt an der Karte „Portfolio-Gesamtwert“ integriert.',
    ],
  },
  {
    version: '2.3.2',
    date: '2026-12-15',
    title: 'Hotfix: Mobiles Dock auf Desktop ausgeblendet',
    highlights: [
      'CSS-Media-Query für .kt-mobile-dock ergänzt, sodass die schwebende Bottom-Button-Leiste strikt nur in der mobilen Ansicht (< 640px) erscheint und nicht mehr auf dem Desktop.',
    ],
  },
  {
    version: '2.3.1',
    date: '2026-12-15',
    title: 'Hotfix: Dashboard-Ladefehler (White Screen) behoben',
    highlights: [
      'React-Hook-Reihenfolge-Fehler in Dashboard.tsx (useMemo nach frühem Lade-Return) behoben, der nach dem FIFO-Laden zu einer weißen Seite führte.',
    ],
  },
  {
    version: '2.3.0',
    date: '2026-12-15',
    title: 'Dashboard Live-Portfolio-Grafik, globale Filter, mobiles Dock & Aufräumen',
    highlights: [
      'Dashboard zeigt die interaktive Live-Portfolio-Verlaufsgrafik (24H bis ALLE) direkt über den Jahresendbeständen & Haltefristen.',
      'Globale Portfolio-Filter (z. B. Coins < 10 € ausblenden, Börsenauswahl, Suche) greifen jetzt durchgängig in allen Tools (Dashboard, Live-Portfolio, Portfolio, Ledger und Bestandsliste im Steuer-Export).',
      'Mobile Ansicht nutzt eine schwebende Bottom-Button-Leiste im BitAxeTool-Stil für alle Tools.',
      'Steuerjahr startet automatisch mit dem aktuellen Kalenderjahr; Farbschema „WebUntis-Stil“ in „Hell (FLB-Blau)“ umbenannt; Sparpläne-Tool entfernt.',
    ],
  },
  {
    version: '2.2.2',
    date: '2026-12-15',
    title: 'Bitvavo Komplett-Historie & Bitpanda Public API v1 Operations-Parser',
    highlights: [
      'Bitvavo API Sync übergibt nun standardmäßig fromDate (ab 2020-01-01), sodass die gesamte Historie statt nur der letzten 24 Stunden abgerufen wird.',
      'Bitpanda Public API v1 (/v1/operations) unterstützt jetzt vollständig das neue mehrteilige Operations-/Leg-Schema inkl. UUID-Asset-Auflösung (/v1/assets), Sparplänen, Swaps, Staking-Rewards und Filterung von Margin-/Stake-Umbuchungen.',
      'CSV-zu-API-Deduplizierung erkennt zusätzlich exakte CET/CEST-Zeitzonenversätze (+1h / +2h) älterer CSV-Exporte zuverlässig als Duplikate.',
    ],
  },
  {
    version: '2.2.1',
    date: '2026-12-15',
    title: 'Automatischer Serverzeit-Abgleich für Börsen-APIs',
    highlights: [
      'Bitvavo (/v2/time), Binance (/api/v3/time) und Coinbase (/v2/time) gleichen vor signierten Anfragen automatisch die Serverzeit ab, sodass lokale Windows-Uhrabweichungen keine HTTP-403-Zeitfensterfehler mehr auslösen.',
      'Bitvavo-Access-Window auf 60 Sekunden und Binance recvWindow auf 30 Sekunden erhöht.',
    ],
  },
  {
    version: '2.2.0',
    date: '2026-12-15',
    title: 'Kostenlose Read-Only Börsen-APIs (Bitvavo, Bitpanda, Coinbase, Binance)',
    highlights: [
      'Neuer Tab „Börsen-API Sync“ im Import-Bereich: Direkter, kostenloser Read-Only-Abruf von Transaktionen ohne manuelle CSV-Exporte.',
      'Unterstützte kostenlose APIs: Bitvavo (API v2 HMAC), Bitpanda (Public API v1 & Legacy-Fallback), Coinbase (CDP ECDSA/ES256 JWT) und Binance (Spot/Capital/Convert API v3).',
      '100 % lokale Speicherung der Zugangsdaten in SQLite (maskierte Anzeige im Frontend), Verbindungstest, Ein-Klick-Sync für einzelne oder alle Börsen sowie automatische Deduplizierung gegen bestehende CSV-Buchungen.',
    ],
  },
  {
    version: '2.1.2',
    date: '2026-12-15',
    title: 'Schnittstellen-Härtung (Anycoin, Ledger Live, Bitpanda) & Dublettenschutz',
    highlights: [
      'Anycoin Direct Parser erweitert: EN/NL-Header-Unterstützung, korrekte Auswertung von VaultTransfer-Richtungen (TRANSFER_OUT vs. TRANSFER_IN) und sichere Ausgangsspalten bei Withdraw/Sell.',
      'Ledger Live Parser verbessert: Reine Gebühren-Operationen (FEES, Cosmos DELEGATE/VOTE) werden als FEE statt fälschlich als TRANSFER_IN erfasst; Coin-Gebühren werden mit Gegenwert in EUR umgerechnet.',
      'Bitpanda Parser: Führende/schließende Anführungszeichen um Metadaten-Benutzernamen entfernt.',
      'Inhaltliche Re-Import-Deduplizierung beim CSV-Import verhindert Duplikate bei verschobenen Zeilenindizes.',
    ],
  },
  {
    version: '2.1.1',
    date: '2026-12-15',
    title: 'Nativer Windows System-Tray-Modus (Feedbackhub-Stil)',
    highlights: [
      'Kryptotracker läuft standardmäßig dauerhaft im Windows-System-Tray (64-Bit-sicher über natives Win32 Shell_NotifyIconW inkl. TaskbarCreated-Wiederherstellung) und öffnet die Oberfläche direkt im Browser.',
      'Tray-Kontextmenü: Im Browser öffnen, LAN-URL kopieren, Kurse aktualisieren und sauber beenden; Linksklick/Doppelklick öffnet die App.',
      'Stiller Hintergrundstart über --headless (Autostart / Start_Hintergrunddienst.vbs); optionales Desktop-Fenster weiter über --window verfügbar.',
    ],
  },
  {
    version: '2.1.0',
    date: '2026-12-15',
    title: 'Live-Portfolio, frei einstellbare Filter-Seitenleiste & Diagnose-Log',
    highlights: [
      'Live-Portfolio im CoinMarketCap-Stil: Gesamtwert des eigenen Portfolios (inkl. 24h-Änderung, FIFO-Einstandswert & Gesamt-GuV) und interaktiver historischer Portfolio-Verlauf (24H bis ALLE / bis zu 2000 Tage).',
      'Aufgeschlüsselte Portfolio-Coins mit Sparkline-Verlauf, Börsen-/Wallet-Aufschlüsselung und aufklappbarem historischen Einzelcoin-Chart inkl. Kurs-CSV-Export.',
      'Rechte Filter-Seitenleiste per Burgermenü im Header: frei einstellbarer EUR-Schwellenwert (Standard < 10 €), Börsen-/Wallet-Chips, Suche, 24h-Trend, GuV und Sortierung.',
      'Versionierung mit Changelog-Modal sowie integriertes Frontend- & Backend-Diagnose-Log direkt am Ende der Seitenleiste.',
    ],
  },
  {
    version: '2.0.0',
    date: '2026-12-15',
    title: 'Native Windows-App, SQLite-Datenbank, Live-Kurse & Sparpläne',
    highlights: [
      'Eigenständige Windows-Anwendung (PyWebView + System-Tray + PyInstaller + Inno Setup) mit lokalem FastAPI/Uvicorn-Server, mDNS (kryptotracker.local) und LAN-QR-Code.',
      'Zentrale SQLite-Datenbank (data/kryptotracker.db) inkl. automatischer Einmal-Migration bestehender Browser-IndexedDB-Daten.',
      'Kostenloses Multi-Provider-Kurstracking (FreeCryptoAPI, Binance, CryptoCompare, CoinGecko, EZB-Wechselkurse) mit WebSocket-Live-Stream.',
      'Krypto-Sparpläne (DCA) in EUR, USD, CHF oder GBP mit automatischer Verbuchung ins Steuer-Ledger.',
      'Deutsches Steuerrecht 2025/2026 (§ 23 EStG, § 188 BGB, BMF-Schreiben 06.03.2025, Wallet- & Gesamt-FIFO) inkl. PDF- & Excel-Export.',
      'Lerntoolbox-Design mit 5 umschaltbaren Themes (WebUntis-Stil, Hell, Dunkel, Graustufen, Dunkelgrau).',
    ],
  },
];
