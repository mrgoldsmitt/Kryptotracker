export const APP_VERSION = '2.1.2';

export interface ChangelogRelease {
  version: string;
  date: string; // YYYY-MM-DD
  title: string;
  highlights: string[];
}

export const APP_CHANGELOG: ChangelogRelease[] = [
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
