import { describe, it, expect } from 'vitest';
import { FIFOEngine } from './fifoEngine';
import type { Transaction } from './db';
import { CSVParser } from './parsers';
import { calculateHoldingsByExchange, calculateCurrentHoldings } from './portfolioUtils';

describe('FIFOEngine Steuerberechnung', () => {

  it('sollte kurzfristige Gewinne korrekt berechnen (Haltefrist < 365 Tage)', () => {
    const txs: Transaction[] = [
      {
        id: '1',
        timestamp: '2025-01-01T10:00:00Z',
        type: 'BUY',
        asset: 'BTC',
        amount: 1.0,
        priceEur: 50000,
        feeEur: 100,
        exchange: 'Bitvavo'
      },
      {
        id: '2',
        timestamp: '2025-06-01T12:00:00Z',
        type: 'SELL',
        asset: 'BTC',
        amount: 1.0,
        priceEur: 60000,
        feeEur: 150,
        exchange: 'Bitvavo'
      }
    ];

    const result = FIFOEngine.calculateTax(txs, 2025);

    expect(result.totalTaxableGains).toBe(60000 - 150 - (50000 + 100)); // 9750
    expect(result.totalTaxFreeGains).toBe(0);
    expect(result.taxMatches.length).toBe(1);
    expect(result.taxMatches[0].isTaxable).toBe(true);
    expect(result.taxMatches[0].holdingDays).toBe(151);
  });

  it('sollte langfristige Gewinne steuerfrei halten (Haltefrist >= 365 Tage)', () => {
    const txs: Transaction[] = [
      {
        id: '1',
        timestamp: '2024-01-01T10:00:00Z',
        type: 'BUY',
        asset: 'BTC',
        amount: 1.0,
        priceEur: 40000,
        feeEur: 100,
        exchange: 'Bitvavo'
      },
      {
        id: '2',
        timestamp: '2025-01-05T12:00:00Z', // > 365 days
        type: 'SELL',
        asset: 'BTC',
        amount: 1.0,
        priceEur: 60000,
        feeEur: 150,
        exchange: 'Bitvavo'
      }
    ];

    const result = FIFOEngine.calculateTax(txs, 2025);

    expect(result.totalTaxableGains).toBe(0);
    expect(result.totalTaxFreeGains).toBe(60000 - 150 - (40000 + 100)); // 19750
    expect(result.taxMatches.length).toBe(1);
    expect(result.taxMatches[0].isTaxable).toBe(false);
    expect(result.taxMatches[0].holdingDays).toBe(370);
  });

  it('sollte Staking-Einnahmen separat erfassen und Anschaffungskosten anlegen', () => {
    const txs: Transaction[] = [
      {
        id: '1',
        timestamp: '2025-02-01T10:00:00Z',
        type: 'STAKING',
        asset: 'ETH',
        amount: 2.0,
        priceEur: 6000, // market value at receipt: €3,000/ETH
        feeEur: 0,
        exchange: 'Coinbase'
      },
      {
        id: '2',
        timestamp: '2025-05-01T12:00:00Z',
        type: 'SELL',
        asset: 'ETH',
        amount: 1.0,
        priceEur: 4000, // sells 1 ETH for €4,000
        feeEur: 50,
        exchange: 'Coinbase'
      }
    ];

    const result = FIFOEngine.calculateTax(txs, 2025);

    // Staking income itself should be captured
    expect(result.totalStakingIncome).toBe(6000);
    
    // Sell gains: proceeds (4000 - 50) - cost (3000 + 0) = 950
    expect(result.totalTaxableGains).toBe(950);
    expect(result.taxMatches.length).toBe(1);
    expect(result.taxMatches[0].buyTxId).toBe('1'); // matched with staking lot
  });

  it('sollte Transfers innerhalb von 1 Stunde als steuerneutral verknüpfen', () => {
    const txs: Transaction[] = [
      {
        id: 'out1',
        timestamp: '2025-03-01T12:00:00Z',
        type: 'TRANSFER_OUT',
        asset: 'SOL',
        amount: 10.0,
        priceEur: 0,
        feeEur: 0,
        exchange: 'Bitvavo'
      },
      {
        id: 'in1',
        timestamp: '2025-03-01T12:15:00Z', // 15 mins later
        type: 'TRANSFER_IN',
        asset: 'SOL',
        amount: 9.99, // 0.01 SOL transfer fee
        priceEur: 0,
        feeEur: 0,
        exchange: 'Ledger'
      }
    ];

    const paired = FIFOEngine.pairTransfers(txs);

    const outTx = paired.find(t => t.id === 'out1');
    const inTx = paired.find(t => t.id === 'in1');

    expect(outTx?.linkedTransferId).toBe('in1');
    expect(inTx?.linkedTransferId).toBe('out1');
    expect(outTx?.notes).toContain('Transfergebühr: 0.010000 SOL');
  });

  it('sollte Ledger Live CSV-Dateien korrekt erkennen und parsen sowie Transfers verknüpfen', () => {
    const headers = ['Operation Date', 'Status', 'Currency Ticker', 'Operation Type', 'Operation Amount', 'Operation Fees', 'Operation Hash', 'Account Name', 'Countervalue Value'];
    
    // 1. Detection test
    const detected = CSVParser.detectExchangeFormat(headers);
    expect(detected).toBe('LEDGER');

    // Parse the mock CSV data rows directly
    const rows = [
      {
        'Operation Date': '2025-03-01 12:15:00',
        'Status': 'Confirmed',
        'Currency Ticker': 'SOL',
        'Operation Type': 'IN',
        'Operation Amount': '9.99',
        'Operation Fees': '0.000005',
        'Operation Hash': '0xABC123',
        'Account Name': 'MySolAccount',
        'Countervalue Value': '1200.50'
      },
      {
        'Operation Date': '2025-04-01 15:00:00',
        'Status': 'Confirmed',
        'Currency Ticker': 'ETH',
        'Operation Type': 'OUT',
        'Operation Amount': '-0.5',
        'Operation Fees': '0.002',
        'Operation Hash': '0xDEF456',
        'Account Name': 'MyEthAccount',
        'Countervalue Value': '1800.00'
      },
      {
        'Operation Date': '2025-05-01 18:30:00',
        'Status': 'Confirmed',
        'Currency Ticker': 'DOT',
        'Operation Type': 'REWARD',
        'Operation Amount': '1.5',
        'Operation Fees': '0.0',
        'Operation Hash': '0xGHI789',
        'Account Name': 'MyDotAccount',
        'Countervalue Value': '9.50'
      }
    ];

    const parsedTxs = CSVParser.parseLedger(rows);

    expect(parsedTxs.length).toBe(3);

    // Verify SOL Transaction (TRANSFER_IN)
    const solTx = parsedTxs[0];
    expect(solTx.asset).toBe('SOL');
    expect(solTx.amount).toBe(9.99);
    expect(solTx.type).toBe('TRANSFER_IN');
    expect(solTx.priceEur).toBe(1200.50);
    expect(solTx.exchange).toBe('Ledger Live (MySolAccount)');

    // Verify ETH Transaction (TRANSFER_OUT)
    const ethTx = parsedTxs[1];
    expect(ethTx.asset).toBe('ETH');
    expect(ethTx.amount).toBe(0.5); // should be absolute value
    expect(ethTx.type).toBe('TRANSFER_OUT');
    expect(ethTx.priceEur).toBe(1800.00);

    // Verify DOT Transaction (STAKING)
    const dotTx = parsedTxs[2];
    expect(dotTx.asset).toBe('DOT');
    expect(dotTx.amount).toBe(1.5);
    expect(dotTx.type).toBe('STAKING');
    expect(dotTx.priceEur).toBe(9.50);

    // 2. Transfer Pairing Test between parsed Ledger SOL and a Coinbase TRANSFER_OUT
    const exchangeOutSOL: Transaction = {
      id: 'coinbase-out',
      timestamp: '2025-03-01T12:00:00Z', // 15 mins before SOL IN
      type: 'TRANSFER_OUT',
      asset: 'SOL',
      amount: 10.0,
      priceEur: 0,
      feeEur: 0,
      exchange: 'Coinbase'
    };

    const allTxs = [exchangeOutSOL, ...parsedTxs];
    const paired = FIFOEngine.pairTransfers(allTxs);

    const outTx = paired.find(t => t.id === 'coinbase-out');
    const inTx = paired.find(t => t.id === solTx.id);

    expect(outTx?.linkedTransferId).toBe(solTx.id);
    expect(inTx?.linkedTransferId).toBe('coinbase-out');
  });

  it('sollte Coinbase CSV-Dateien mit Metadaten-Kopfzeilen, korrupten Währungszeichen und UTC-Daten korrekt parsen', async () => {
    const rawCSV = `Transactions
User,Sebastian Schmidt,9ab6d0d4-3842-5340-9c7d-823b7c32f938

ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes,Sender Address,Recipient Address
69f294af9abdf5c24cbb880,2026-04-29 23:30:55 UTC,Staking Income,SOL,0.00127002951,EUR,,Ç¨71.07950564,,Ç¨0.09027,,Ç¨0.09027,,Ç¨0.00,,,`;

    // Parse raw CSV
    const parsed = await CSVParser.parseRawCSV(rawCSV);
    
    // Verify metadata extraction
    expect(parsed.metadata).toBeDefined();
    expect(parsed.metadata?.userName).toBe('Sebastian Schmidt');
    expect(parsed.metadata?.userId).toBe('9ab6d0d4-3842-5340-9c7d-823b7c32f938');
    
    // Verify format detection
    const format = CSVParser.detectExchangeFormat(parsed.headers);
    expect(format).toBe('COINBASE');
    
    // Verify rows parsing
    expect(parsed.rows.length).toBe(1);
    
    const txs = CSVParser.parseCoinbase(parsed.rows, parsed.metadata);
    expect(txs.length).toBe(1);
    
    const tx = txs[0];
    expect(tx.exchange).toBe('Coinbase (Sebastian Schmidt)');
    expect(tx.type).toBe('STAKING');
    expect(tx.asset).toBe('SOL');
    expect(tx.amount).toBe(0.00127002951);
    expect(tx.priceEur).toBe(0.09027); // Subtotal || Total => Ç¨0.09027 should parse to 0.09027 after double comma alignment
    expect(tx.feeEur).toBe(0.0); // Fees and/or Spread => Ç¨0.00 should parse to 0.0 after double comma alignment
    expect(tx.timestamp).toBe('2026-04-29T23:30:55.000Z'); // Space-separated UTC timestamp should parse safely to ISO Z format
  });

  it('sollte Brutto-Gewinne und Brutto-Verluste separat und korrekt als Netto-Gewinn verrechnen', () => {
    const txs: Transaction[] = [
      // BTC Buy & Sell with gain (+€2000)
      { id: 'b1', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'BTC', amount: 1.0, priceEur: 50000, feeEur: 0, exchange: 'Bitvavo' },
      { id: 's1', timestamp: '2025-02-01T12:00:00Z', type: 'SELL', asset: 'BTC', amount: 1.0, priceEur: 52000, feeEur: 0, exchange: 'Bitvavo' },
      // ETH Buy & Sell with loss (-€800)
      { id: 'b2', timestamp: '2025-01-10T10:00:00Z', type: 'BUY', asset: 'ETH', amount: 10.0, priceEur: 20000, feeEur: 0, exchange: 'Bitvavo' },
      { id: 's2', timestamp: '2025-02-15T12:00:00Z', type: 'SELL', asset: 'ETH', amount: 10.0, priceEur: 19200, feeEur: 0, exchange: 'Bitvavo' }
    ];

    const result = FIFOEngine.calculateTax(txs, 2025);

    expect(result.totalGrossTaxableGains).toBe(2000);
    expect(result.totalGrossTaxableLosses).toBe(800);
    expect(result.totalTaxableGains).toBe(1200); // 2000 - 800
    expect(result.taxMatches.length).toBe(2);
  });

  it('sollte Netto-Verlust korrekt ausweisen wenn Verluste die Gewinne übersteigen', () => {
    const txs: Transaction[] = [
      // BTC Buy & Sell with gain (+€500)
      { id: 'b1', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'BTC', amount: 1.0, priceEur: 50000, feeEur: 0, exchange: 'Bitvavo' },
      { id: 's1', timestamp: '2025-02-01T12:00:00Z', type: 'SELL', asset: 'BTC', amount: 1.0, priceEur: 50500, feeEur: 0, exchange: 'Bitvavo' },
      // ETH Buy & Sell with loss (-€1500)
      { id: 'b2', timestamp: '2025-01-10T10:00:00Z', type: 'BUY', asset: 'ETH', amount: 10.0, priceEur: 20000, feeEur: 0, exchange: 'Bitvavo' },
      { id: 's2', timestamp: '2025-02-15T12:00:00Z', type: 'SELL', asset: 'ETH', amount: 10.0, priceEur: 18500, feeEur: 0, exchange: 'Bitvavo' }
    ];

    const result = FIFOEngine.calculateTax(txs, 2025);

    expect(result.totalGrossTaxableGains).toBe(500);
    expect(result.totalGrossTaxableLosses).toBe(1500);
    expect(result.totalTaxableGains).toBe(-1000); // Net loss
  });

  it('sollte Bitvavo CSV-Dateien mit neueren Headern, Staking und Trades korrekt erkennen und parsen', async () => {
    const rawCSV = `Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address
Europe/Berlin,2026-05-18,13:06:51,staking,HYPE,0.00115508,,,,,,Distributed,f3de47da-b5e8-4626-b10a-80a29864c288,
Europe/Berlin,2026-05-19,10:00:00,buy,BTC,0.01,EUR,60000,EUR,-600.00,EUR,1.50,Completed,tx-buy-id-123,`;

    const parsed = await CSVParser.parseRawCSV(rawCSV);
    const detected = CSVParser.detectExchangeFormat(parsed.headers);
    expect(detected).toBe('BITVAVO');

    const txs = CSVParser.parseBitvavo(parsed.rows);
    expect(txs.length).toBe(2);

    // Verify Staking Tx
    const stakingTx = txs[0];
    expect(stakingTx.type).toBe('STAKING');
    expect(stakingTx.asset).toBe('HYPE');
    expect(stakingTx.amount).toBe(0.00115508);
    expect(stakingTx.priceEur).toBe(0);
    expect(stakingTx.feeEur).toBe(0);
    expect(stakingTx.timestamp).toBe('2026-05-18T13:06:51.000Z');

    // Verify Buy Tx
    const buyTx = txs[1];
    expect(buyTx.type).toBe('BUY');
    expect(buyTx.asset).toBe('BTC');
    expect(buyTx.amount).toBe(0.01);
    expect(buyTx.priceEur).toBe(600); // directly 600 from Received/Paid Amount absolute value
    expect(buyTx.feeEur).toBe(1.50);
    expect(buyTx.timestamp).toBe('2026-05-19T10:00:00.000Z');
  });

  it('sollte beim generischen Mapping nicht abstuerzen wenn ein ungueltiger Zeitstempel (z. B. Europe/Berlin) zugewiesen wird', () => {
    const rows = [
      {
        'Timezone': 'Europe/Berlin',
        'Asset': 'BTC',
        'Amount': '0.5',
        'Type': 'buy'
      }
    ];

    const mapping = {
      timestampCol: 'Timezone', // Incorrect mapping (corresponds to Europe/Berlin)
      typeCol: 'Type',
      assetCol: 'Asset',
      amountCol: 'Amount',
      priceEurCol: '',
      feeEurCol: '',
      exchangeName: 'Test Crash',
      typeMapping: {}
    };

    // This should NOT throw "RangeError: Invalid time value" and instead parse safely
    expect(() => {
      const txs = CSVParser.parseGenericWithMapping(rows, mapping);
      expect(txs.length).toBe(1);
      expect(txs[0].asset).toBe('BTC');
      expect(txs[0].amount).toBe(0.5);
      expect(txs[0].timestamp).toBeDefined();
    }).not.toThrow();
  });
  it('sollte Bitpanda CSV-Dateien mit Metadaten-Kopfzeilen, Fiat-Deposits und Krypto-Trades korrekt parsen und Metadaten extrahieren', async () => {
    const rawCSV = `Disclaimer: All data is without guarantee, errors and changes are reserved.
Sebastian Schmidt, 1989-08-26
s_schmidt@outlook.de
Account opened at: 2021-05-07T18:24:41+02:00
Venue: Bitpanda
Reported by Bitpanda GmbH
Transaction ID ,Timestamp,"Transaction Type",In/Out,"Amount Fiat",Fiat,"Amount Asset",Asset,"Asset market price","Asset market price currency","Asset class","Product ID",Fee,"Fee asset","Fee percent",Spread,"Spread Currency","Tax Fiat"
E76e85706-7e42-4324-8acd-f75d897b4258,2021-05-07T18:39:35+02:00,deposit,incoming,25.00,EUR,-,EUR,-,-,Fiat,-,0.37000000,EUR,-,-,-,0.00
A87f95706-8e42-4324-8acd-f75d897b4259,2021-05-08T10:00:00+02:00,buy,incoming,50.00,EUR,0.001,BTC,50000.00,EUR,Crypto,BTC-EUR,0.50,EUR,-,-,-,0.00
M123456-1,2021-05-08T11:00:00+02:00,buy,incoming,90.00,EUR,90.00,EURCV,1.00,EUR,Crypto,EURCV-EUR,0.00,EUR,-,-,-,0.00
M123456-2,2021-05-08T12:00:00+02:00,sell,outgoing,90.00,EUR,90.00,EURCV,1.00,EUR,Crypto,EURCV-EUR,0.00,EUR,-,-,-,0.00
M123456-3,2021-05-08T13:00:00+02:00,buy,incoming,30.00,EUR,30.00,EUR,1.00,EUR,Fiat,EUR-EUR,0.00,EUR,-,-,-,0.00`;

    const parsed = await CSVParser.parseRawCSV(rawCSV);
    
    // Verify metadata
    expect(parsed.metadata).toBeDefined();
    expect(parsed.metadata?.userName).toBe('Sebastian Schmidt');
    expect(parsed.metadata?.userId).toBe('s_schmidt@outlook.de');

    // Verify format detection
    const format = CSVParser.detectExchangeFormat(parsed.headers);
    expect(format).toBe('BITPANDA');

    // Parse transactions - EUR fiat deposits, EURCV margin trades and EUR buys must be skipped.
    const txs = CSVParser.parseBitpanda(parsed.rows, parsed.metadata);
    expect(txs.length).toBe(1);

    // Verify Crypto Buy Tx
    const buyTx = txs[0];
    expect(buyTx.exchange).toBe('Bitpanda (Sebastian Schmidt)');
    expect(buyTx.type).toBe('BUY');
    expect(buyTx.asset).toBe('BTC');
    expect(buyTx.amount).toBe(0.001);
    expect(buyTx.priceEur).toBe(50.00);
    expect(buyTx.feeEur).toBe(0.50);
    expect(buyTx.timestamp).toBe('2021-05-08T08:00:00.000Z'); // UTC format
  });

  it('sollte deutsche und englische Ein-/Auszahlungsbegriffe korrekt als TRANSFER_IN und TRANSFER_OUT parsen', () => {
    // English terms
    expect(CSVParser.determineTransactionType('Send')).toBe('TRANSFER_OUT');
    expect(CSVParser.determineTransactionType('Withdrawal')).toBe('TRANSFER_OUT');
    expect(CSVParser.determineTransactionType('Out')).toBe('TRANSFER_OUT');
    expect(CSVParser.determineTransactionType('Receive')).toBe('TRANSFER_IN');
    expect(CSVParser.determineTransactionType('Deposit')).toBe('TRANSFER_IN');
    expect(CSVParser.determineTransactionType('In')).toBe('TRANSFER_IN');

    // German terms
    expect(CSVParser.determineTransactionType('Senden')).toBe('TRANSFER_OUT');
    expect(CSVParser.determineTransactionType('Auszahlung')).toBe('TRANSFER_OUT');
    expect(CSVParser.determineTransactionType('Abhebung')).toBe('TRANSFER_OUT');
    expect(CSVParser.determineTransactionType('Entnahme')).toBe('TRANSFER_OUT');
    expect(CSVParser.determineTransactionType('Ausgehend')).toBe('TRANSFER_OUT');
    expect(CSVParser.determineTransactionType('Einzahlung')).toBe('TRANSFER_IN');
    expect(CSVParser.determineTransactionType('Empfangen')).toBe('TRANSFER_IN');
    expect(CSVParser.determineTransactionType('Eingehend')).toBe('TRANSFER_IN');
  });

  it('sollte Ledger Live Unterkonten unter "Ledger Live" in calculateHoldingsByExchange zusammenfassen', () => {
    const txs: Transaction[] = [
      { id: '1', timestamp: '2025-01-01T10:00:00Z', type: 'TRANSFER_IN', asset: 'XRP', amount: 100, priceEur: 50, feeEur: 0, exchange: 'Ledger Live (XRP 1)' },
      { id: '2', timestamp: '2025-01-02T10:00:00Z', type: 'TRANSFER_IN', asset: 'BTC', amount: 0.5, priceEur: 15000, feeEur: 0, exchange: 'Ledger Live (Bitcoin)' },
      { id: '3', timestamp: '2025-01-03T10:00:00Z', type: 'TRANSFER_IN', asset: 'ETH', amount: 1.0, priceEur: 1800, feeEur: 0, exchange: 'Ledger Live (Base 1)' },
      { id: '4', timestamp: '2025-01-04T10:00:00Z', type: 'TRANSFER_OUT', asset: 'ETH', amount: 0.1, priceEur: 180, feeEur: 0, exchange: 'Ledger Live (Base 1)' }
    ];

    const holdingsByExchange = calculateHoldingsByExchange(txs);

    expect(holdingsByExchange['Ledger Live']).toBeDefined();
    expect(holdingsByExchange['Ledger Live']['XRP']).toBe(100);
    expect(holdingsByExchange['Ledger Live']['BTC']).toBe(0.5);
    expect(holdingsByExchange['Ledger Live']['ETH']).toBe(0.9); // 1.0 - 0.1
    expect(Object.keys(holdingsByExchange).length).toBe(1); // Only Ledger Live should be present
  });

  it('sollte Fiat-Währungen (EUR, USD, CHF, GBP) komplett aus calculateCurrentHoldings und calculateHoldingsByExchange herausfiltern', () => {
    const txs: Transaction[] = [
      { id: '1', timestamp: '2025-01-01T10:00:00Z', type: 'TRANSFER_IN', asset: 'EUR', amount: 1000, priceEur: 1000, feeEur: 0, exchange: 'Bitvavo' },
      { id: '2', timestamp: '2025-01-02T10:00:00Z', type: 'BUY', asset: 'BTC', amount: 0.1, priceEur: 5000, feeEur: 0, exchange: 'Bitvavo' },
      { id: '3', timestamp: '2025-01-03T10:00:00Z', type: 'TRANSFER_IN', asset: 'USD', amount: 500, priceEur: 450, feeEur: 0, exchange: 'Coinbase' }
    ];

    const currentHoldings = calculateCurrentHoldings(txs);
    expect(currentHoldings['BTC']).toBe(0.1);
    expect(currentHoldings['EUR']).toBeUndefined();
    expect(currentHoldings['USD']).toBeUndefined();

    const holdingsByExchange = calculateHoldingsByExchange(txs);
    expect(holdingsByExchange['Bitvavo']).toBeDefined();
    expect(holdingsByExchange['Bitvavo']['BTC']).toBe(0.1);
    expect(holdingsByExchange['Bitvavo']['EUR']).toBeUndefined();
    expect(holdingsByExchange['Coinbase']).toBeUndefined(); // Should be fully empty and pruned since USD is excluded
  });

  it('sollte Fiat-Währungen komplett aus den FIFO-Jahresendbeständen (yearEndBalances) in calculateTax filtern', () => {
    const txs: Transaction[] = [
      { id: '1', timestamp: '2025-01-01T10:00:00Z', type: 'TRANSFER_IN', asset: 'EUR', amount: 1000, priceEur: 1000, feeEur: 0, exchange: 'Bitvavo' },
      { id: '2', timestamp: '2025-01-02T10:00:00Z', type: 'BUY', asset: 'BTC', amount: 0.1, priceEur: 5000, feeEur: 0, exchange: 'Bitvavo' },
      { id: '3', timestamp: '2025-01-03T10:00:00Z', type: 'TRANSFER_IN', asset: 'USD', amount: 500, priceEur: 450, feeEur: 0, exchange: 'Coinbase' }
    ];

    const result = FIFOEngine.calculateTax(txs, 2025);
    
    // yearEndBalances should ONLY contain BTC, and fully exclude EUR or USD
    expect(result.yearEndBalances.length).toBe(1);
    expect(result.yearEndBalances[0].asset).toBe('BTC');
    expect(result.yearEndBalances[0].amount).toBe(0.1);
  });

  it('sollte Coinbase Convert Transaktionen mit negativem Betrag als SELL und positivem als BUY parsen und Mengen positiv halten', () => {
    const rows = [
      {
        'Timestamp': '2026-01-27 07:19:14 UTC',
        'Transaction Type': 'Convert',
        'Asset': 'ALGO',
        'Quantity Transacted': '-456.919997',
        'Spot Price at Transaction': '0.1013288103',
        'Subtotal': '44.56078',
        'Total (inclusive of fees and/or spread)': '45.43105',
        'Fees and/or Spread': '0.87027'
      },
      {
        'Timestamp': '2026-01-27 07:19:14 UTC',
        'Transaction Type': 'Convert',
        'Asset': 'USDC',
        'Quantity Transacted': '53.936835',
        'Spot Price at Transaction': '0.84277',
        'Subtotal': '45.43105',
        'Total (inclusive of fees and/or spread)': '45.43105',
        'Fees and/or Spread': '0'
      }
    ];

    const parsed = CSVParser.parseCoinbase(rows);

    expect(parsed.length).toBe(2);

    // Verify ALGO outflow (SELL)
    const algoTx = parsed.find(tx => tx.asset === 'ALGO');
    expect(algoTx).toBeDefined();
    expect(algoTx?.type).toBe('SELL');
    expect(algoTx?.amount).toBe(456.919997); // Positive!
    expect(algoTx?.priceEur).toBe(44.56078);
    expect(algoTx?.feeEur).toBe(0.87027);

    // Verify USDC inflow (BUY)
    const usdcTx = parsed.find(tx => tx.asset === 'USDC');
    expect(usdcTx).toBeDefined();
    expect(usdcTx?.type).toBe('BUY');
    expect(usdcTx?.amount).toBe(53.936835); // Positive!
    expect(usdcTx?.priceEur).toBe(45.43105);
    expect(usdcTx?.feeEur).toBe(0);
  });

  it('sollte deutsche Coinbase Konvertierung Transaktionen mit negativem Betrag als SELL und positivem als BUY parsen', () => {
    const rows = [
      {
        'Timestamp': '2026-01-27 07:19:14 UTC',
        'Transaction Type': 'Konvertierung von ETH in BTC',
        'Asset': 'ETH',
        'Quantity Transacted': '-0.5',
        'Spot Price at Transaction': '3000.00',
        'Subtotal': '1500.00',
        'Total (inclusive of fees and/or spread)': '1505.00',
        'Fees and/or Spread': '5.00'
      },
      {
        'Timestamp': '2026-01-27 07:19:14 UTC',
        'Transaction Type': 'Konvertierung von ETH in BTC',
        'Asset': 'BTC',
        'Quantity Transacted': '0.025',
        'Spot Price at Transaction': '60000.00',
        'Subtotal': '1500.00',
        'Total (inclusive of fees and/or spread)': '1500.00',
        'Fees and/or Spread': '0'
      }
    ];

    const parsed = CSVParser.parseCoinbase(rows);

    expect(parsed.length).toBe(2);

    const ethTx = parsed.find(tx => tx.asset === 'ETH');
    expect(ethTx).toBeDefined();
    expect(ethTx?.type).toBe('SELL');
    expect(ethTx?.amount).toBe(0.5);
    expect(ethTx?.priceEur).toBe(1500.00);

    const btcTx = parsed.find(tx => tx.asset === 'BTC');
    expect(btcTx).toBeDefined();
    expect(btcTx?.type).toBe('BUY');
    expect(btcTx?.amount).toBe(0.025);
  });

  it('sollte Coinbase Transfer-Transaktionen mit internen Notizen (wie Tresor, Staking) überspringen, aber Coinbase Pro und Card Transfers behalten', () => {
    const rows = [
      {
        'Timestamp': '2026-01-01 10:00:00 UTC',
        'Transaction Type': 'Kauf',
        'Asset': 'LINK',
        'Quantity Transacted': '118.6',
        'Subtotal': '983.00',
        'Total (inclusive of fees and/or spread)': '983.00',
        'Fees and/or Spread': '0.00',
        'Notes': 'Bought LINK'
      },
      {
        'Timestamp': '2026-01-05 12:00:00 UTC',
        'Transaction Type': 'Gesendet',
        'Asset': 'LINK',
        'Quantity Transacted': '-40.06',
        'Subtotal': '332.00',
        'Total (inclusive of fees and/or spread)': '332.00',
        'Fees and/or Spread': '0.00',
        'Notes': 'Gesendet an Coinbase Pro'
      },
      {
        'Timestamp': '2026-01-05 12:15:00 UTC',
        'Transaction Type': 'Erhalten',
        'Asset': 'LINK',
        'Quantity Transacted': '40.06',
        'Subtotal': '332.00',
        'Total (inclusive of fees and/or spread)': '332.00',
        'Fees and/or Spread': '0.00',
        'Notes': 'Empfangen von Coinbase Pro'
      },
      {
        'Timestamp': '2026-01-06 12:00:00 UTC',
        'Transaction Type': 'Gesendet',
        'Asset': 'LINK',
        'Quantity Transacted': '-20.00',
        'Subtotal': '166.00',
        'Total (inclusive of fees and/or spread)': '166.00',
        'Fees and/or Spread': '0.00',
        'Notes': 'Staking-Übertrag'
      },
      {
        'Timestamp': '2026-01-07 12:00:00 UTC',
        'Transaction Type': 'Staking-Übertrag',
        'Asset': 'LINK',
        'Quantity Transacted': '-10.00',
        'Subtotal': '83.00',
        'Total (inclusive of fees and/or spread)': '83.00',
        'Fees and/or Spread': '0.00',
        'Notes': ''
      },
      {
        'Timestamp': '2026-01-08 12:00:00 UTC',
        'Transaction Type': 'Gesendet',
        'Asset': 'XRP',
        'Quantity Transacted': '-104.59',
        'Subtotal': '122.00',
        'Total (inclusive of fees and/or spread)': '122.00',
        'Fees and/or Spread': '0.00',
        'Notes': 'Tresor-Übertrag'
      },
      {
        'Timestamp': '2026-01-09 12:00:00 UTC',
        'Transaction Type': 'Gesendet',
        'Asset': 'SOL',
        'Quantity Transacted': '-1.50',
        'Subtotal': '120.00',
        'Total (inclusive of fees and/or spread)': '120.00',
        'Fees and/or Spread': '0.00',
        'Notes': 'Card spending'
      }
    ];

    const parsed = CSVParser.parseCoinbase(rows);
    
    // We expect:
    // 1. Kauf -> BUY (kept)
    // 2. Gesendet an Coinbase Pro -> TRANSFER_OUT (kept!)
    // 3. Empfangen von Coinbase Pro -> TRANSFER_IN (kept!)
    // 4. Staking-Übertrag (notes) -> skipped
    // 5. Staking-Übertrag (type) -> skipped
    // 6. Tresor-Übertrag -> skipped
    // 7. Card spending -> TRANSFER_OUT (kept!)
    
    expect(parsed.length).toBe(4);
    
    const buyLink = parsed[0];
    expect(buyLink.type).toBe('BUY');
    expect(buyLink.amount).toBe(118.6);
    
    const sendPro = parsed[1];
    expect(sendPro.type).toBe('TRANSFER_OUT');
    expect(sendPro.amount).toBe(40.06);
    
    const recvPro = parsed[2];
    expect(recvPro.type).toBe('TRANSFER_IN');
    expect(recvPro.amount).toBe(40.06);

    const cardSol = parsed[3];
    expect(cardSol.type).toBe('TRANSFER_OUT');
    expect(cardSol.amount).toBe(1.50);
  });

  it('sollte deutsche Coinbase Konvertiert Transaktionen (z. B. "Konvertiert von BTC in USDC") korrekt als BUY und SELL parsen', () => {
    const rows = [
      {
        'Timestamp': '2026-02-11 19:14:02 UTC',
        'Transaction Type': 'Konvertiert von BTC in USDC',
        'Asset': 'BTC',
        'Quantity Transacted': '-0.015',
        'Spot Price at Transaction': '60000.00',
        'Subtotal': '900.00',
        'Total (inclusive of fees and/or spread)': '905.00',
        'Fees and/or Spread': '5.00'
      },
      {
        'Timestamp': '2026-02-11 19:14:02 UTC',
        'Transaction Type': 'Konvertiert von BTC in USDC',
        'Asset': 'USDC',
        'Quantity Transacted': '900.00',
        'Spot Price at Transaction': '1.00',
        'Subtotal': '900.00',
        'Total (inclusive of fees and/or spread)': '900.00',
        'Fees and/or Spread': '0'
      }
    ];

    const parsed = CSVParser.parseCoinbase(rows);

    expect(parsed.length).toBe(2);

    const btcTx = parsed.find(tx => tx.asset === 'BTC');
    expect(btcTx).toBeDefined();
    expect(btcTx?.type).toBe('SELL');
    expect(btcTx?.amount).toBe(0.015);
    expect(btcTx?.priceEur).toBe(900.00);

    const usdcTx = parsed.find(tx => tx.asset === 'USDC');
    expect(usdcTx).toBeDefined();
    expect(usdcTx?.type).toBe('BUY');
    expect(usdcTx?.amount).toBe(900.00);
  });

  it('sollte exakte 1-Jahres-Haltefrist inkl. Schaltjahr und Jahrestag korrekt prüfen (§ 23 EStG, § 188 BGB)', () => {
    // 2024 ist Schaltjahr (366 Tage)
    // Kauf 15.01.2024 -> 14.01.2025 (365 Tage) = steuerpflichtig!
    // Kauf 15.01.2024 -> 15.01.2025 (exakter Jahrestag, 366 Tage) = steuerpflichtig!
    // Kauf 15.01.2024 -> 16.01.2025 (Folgetag) = steuerfrei!
    const makeTxs = (sellTs: string): Transaction[] => [
      { id: 'b1', timestamp: '2024-01-15T10:00:00Z', type: 'BUY', asset: 'BTC', amount: 1, priceEur: 40000, feeEur: 0, exchange: 'Bitvavo' },
      { id: 's1', timestamp: sellTs, type: 'SELL', asset: 'BTC', amount: 1, priceEur: 50000, feeEur: 0, exchange: 'Bitvavo' },
    ];

    const res365 = FIFOEngine.calculateTax(makeTxs('2025-01-14T12:00:00Z'), 2025);
    expect(res365.taxMatches[0].isTaxable).toBe(true);
    expect(res365.totalTaxableGains).toBe(10000);

    const resAnniversary = FIFOEngine.calculateTax(makeTxs('2025-01-15T12:00:00Z'), 2025);
    expect(resAnniversary.taxMatches[0].isTaxable).toBe(true);
    expect(resAnniversary.totalTaxableGains).toBe(10000);

    const resTaxFree = FIFOEngine.calculateTax(makeTxs('2025-01-16T00:01:00Z'), 2025);
    expect(resTaxFree.taxMatches[0].isTaxable).toBe(false);
    expect(resTaxFree.totalTaxableGains).toBe(0);
    expect(resTaxFree.totalTaxFreeGains).toBe(10000);
  });

  it('sollte Schaltjahr-Kauf am 29.02.2024 korrekt am 28.02.2025 als steuerpflichtig und ab 01.03.2025 als steuerfrei werten (§ 188 Abs. 3 BGB)', () => {
    const makeTxs = (sellTs: string): Transaction[] => [
      { id: 'b1', timestamp: '2024-02-29T10:00:00Z', type: 'BUY', asset: 'ETH', amount: 1, priceEur: 3000, feeEur: 0, exchange: 'Coinbase' },
      { id: 's1', timestamp: sellTs, type: 'SELL', asset: 'ETH', amount: 1, priceEur: 4000, feeEur: 0, exchange: 'Coinbase' },
    ];

    const resFeb28 = FIFOEngine.calculateTax(makeTxs('2025-02-28T23:59:59Z'), 2025);
    expect(resFeb28.taxMatches[0].isTaxable).toBe(true);

    const resMar01 = FIFOEngine.calculateTax(makeTxs('2025-03-01T00:00:00Z'), 2025);
    expect(resMar01.taxMatches[0].isTaxable).toBe(false);
    expect(resMar01.totalTaxFreeGains).toBe(1000);
  });

  it('sollte bei verknüpften internen Transfers Anschaffungsdatum und -kosten in Global- und Wallet-FIFO erhalten', () => {
    const txs: Transaction[] = [
      // Kauf in 2023 auf Bitvavo (für 20.000 €)
      { id: 'buy1', timestamp: '2023-06-01T10:00:00Z', type: 'BUY', asset: 'BTC', amount: 1.0, priceEur: 20000, feeEur: 50, exchange: 'Bitvavo' },
      // Transfer in 2025 zu Ledger Live (mit 0.01 BTC Netzwerkgebühr)
      { id: 'out1', timestamp: '2025-01-10T10:00:00Z', type: 'TRANSFER_OUT', asset: 'BTC', amount: 1.0, priceEur: 0, feeEur: 0, exchange: 'Bitvavo' },
      { id: 'in1', timestamp: '2025-01-10T10:20:00Z', type: 'TRANSFER_IN', asset: 'BTC', amount: 0.99, priceEur: 0, feeEur: 0, exchange: 'Ledger Live' },
      // Verkauf auf Ledger Live in 2025 -> Haltefrist seit 2023-06-01 (> 1 Jahr) & AK 20.050 € pro BTC!
      { id: 'sell1', timestamp: '2025-02-01T10:00:00Z', type: 'SELL', asset: 'BTC', amount: 0.99, priceEur: 80000, feeEur: 0, exchange: 'Ledger Live' },
    ];

    for (const mode of ['global', 'wallet'] as const) {
      const res = FIFOEngine.calculateTax(txs, 2025, { fifoMode: mode });
      expect(res.errors.length).toBe(0);
      expect(res.taxMatches.length).toBe(1);
      expect(res.taxMatches[0].buyTxId).toBe('buy1');
      expect(res.taxMatches[0].isTaxable).toBe(false);
      expect(res.taxMatches[0].acquisitionCost).toBeCloseTo(0.99 * 20050, 2);
      expect(res.totalTaxFreeGains).toBeCloseTo(80000 - 0.99 * 20050, 2);
      expect(res.yearEndBalances.length).toBe(0);
    }
  });

  it('sollte Jahresendbestände für ein Zieljahr nicht durch Verkäufe in Folgejahren verfälschen', () => {
    const txs: Transaction[] = [
      { id: 'b1', timestamp: '2024-05-01T10:00:00Z', type: 'BUY', asset: 'SOL', amount: 10, priceEur: 1000, feeEur: 0, exchange: 'Bitvavo' },
      { id: 's1', timestamp: '2025-06-01T10:00:00Z', type: 'SELL', asset: 'SOL', amount: 10, priceEur: 1500, feeEur: 0, exchange: 'Bitvavo' },
    ];

    const res2024 = FIFOEngine.calculateTax(txs, 2024);
    expect(res2024.yearEndBalances.length).toBe(1);
    expect(res2024.yearEndBalances[0].amount).toBe(10);
  });

  it('sollte FEE-Transaktionen im FIFO-Pool berücksichtigen und Verkaufsgebühren bei Lücken abziehen', () => {
    const txs: Transaction[] = [
      { id: 'b1', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'ETH', amount: 1.0, priceEur: 2000, feeEur: 0, exchange: 'Bitvavo' },
      { id: 'f1', timestamp: '2025-02-01T10:00:00Z', type: 'FEE', asset: 'ETH', amount: 0.1, priceEur: 0, feeEur: 0, exchange: 'Bitvavo' },
      { id: 's1', timestamp: '2025-03-01T10:00:00Z', type: 'SELL', asset: 'ETH', amount: 1.0, priceEur: 3000, feeEur: 10, exchange: 'Bitvavo' },
    ];

    const res = FIFOEngine.calculateTax(txs, 2025);
    // 0.9 ETH gematcht (AK 1800, Erlös 2700 - 9 = 2691 -> +891) + 0.1 ETH Lücke (AK 0, Erlös 300 - 1 = 299 -> +299)
    expect(res.errors.length).toBe(1);
    expect(res.errors[0].amount).toBeCloseTo(0.1, 6);
    expect(res.totalTaxableGains).toBeCloseTo(891 + 299, 2);
  });

  it('sollte pairTransfers ohne Mutation ausführen und unplausible Mengen nicht verknüpfen', () => {
    const txs: Transaction[] = [
      { id: 'out1', timestamp: '2025-03-01T12:00:00Z', type: 'TRANSFER_OUT', asset: 'ETH', amount: 10, priceEur: 0, feeEur: 0, exchange: 'Bitvavo' },
      { id: 'in1', timestamp: '2025-03-01T12:05:00Z', type: 'TRANSFER_IN', asset: 'ETH', amount: 0.01, priceEur: 0, feeEur: 0, exchange: 'Ledger' },
    ];

    const paired = FIFOEngine.pairTransfers(txs);
    expect(txs[0].linkedTransferId).toBeUndefined(); // Keine Mutation am Input
    expect(paired[0].linkedTransferId).toBeUndefined();
    expect(paired[1].linkedTransferId).toBeUndefined();
  });

  it('sollte Anycoin Direct VaultSwap (EURC), VaultTransfer (OUT/IN) und EN-Header korrekt parsen', () => {
    const headers = [
      'Date', 'Time', 'OrderType', 'Transaktions ID', 'Funds source', 'Funds destination',
      'From currency', 'From amount', 'To currency', 'To amount', 'Status', 'Service fee'
    ];
    expect(CSVParser.detectExchangeFormat(headers)).toBe('ANYCOIN');

    const rows = [
      {
        'Date': '2024-12-30',
        'Time': '20:40:10',
        'OrderType': 'VaultSwap',
        'Transaktions ID': 'tx-eurc-1',
        'Funds source': 'Vault',
        'Funds destination': 'Vault',
        'From currency': 'NEAR',
        'From amount': '5,18683657',
        'To currency': 'EURC',
        'To amount': '25,00',
        'Status': 'Abgeschlossen',
        'Service fee': '0,00',
      },
      {
        'Date': '2025-01-06',
        'Time': '21:00:00',
        'OrderType': 'VaultTransfer',
        'Transaktions ID': 'tx-out-1',
        'Funds source': 'Vault',
        'Funds destination': 'bc1qexternal',
        'From currency': 'BTC',
        'From amount': '0,00104000',
        'To currency': '',
        'To amount': '',
        'Status': 'Abgeschlossen',
        'Service fee': '0,00',
      },
      {
        'Date': '2025-01-07',
        'Time': '10:00:00',
        'OrderType': 'VaultTransfer',
        'Transaktions ID': 'tx-in-1',
        'Funds source': 'External wallet',
        'Funds destination': 'Vault',
        'From currency': '',
        'From amount': '',
        'To currency': 'ETH',
        'To amount': '0,05',
        'Status': 'Abgeschlossen',
        'Service fee': '0,00',
      },
    ];

    const txs = CSVParser.parseAnycoin(rows);
    expect(txs).toHaveLength(3);

    expect(txs[0].type).toBe('SELL');
    expect(txs[0].asset).toBe('NEAR');
    expect(txs[0].amount).toBeCloseTo(5.18683657, 8);
    expect(txs[0].priceEur).toBeCloseTo(25.0, 2);

    expect(txs[1].type).toBe('TRANSFER_OUT');
    expect(txs[1].asset).toBe('BTC');
    expect(txs[1].amount).toBeCloseTo(0.00104, 8);

    expect(txs[2].type).toBe('TRANSFER_IN');
    expect(txs[2].asset).toBe('ETH');
    expect(txs[2].amount).toBeCloseTo(0.05, 8);
  });

  it('sollte bei Bitpanda Anführungszeichen um den Benutzernamen entfernen und bei Ledger Live reine Fee-Operationen als FEE parsen', async () => {
    const bitpandaRaw = `Disclaimer: All data is without guarantee
"Sebastian Schmidt, 1989-08-26"
"s_schmidt@outlook.de"
Account opened at: 2021-05-07T18:24:41+02:00
Venue: Bitpanda
Transaction ID,Timestamp,"Transaction Type",In/Out,"Amount Fiat",Fiat,"Amount Asset",Asset,"Asset market price","Asset market price currency","Asset class","Product ID",Fee,"Fee asset"
T1,2025-11-09T18:49:17+01:00,buy,incoming,10.00,EUR,0.00011,BTC,90000.00,EUR,Crypto,BTC-EUR,0.00,EUR`;

    const parsed = await CSVParser.parseRawCSV(bitpandaRaw);
    expect(parsed.metadata?.userName).toBe('Sebastian Schmidt');
    const bpTxs = CSVParser.parseBitpanda(parsed.rows, parsed.metadata);
    expect(bpTxs[0].exchange).toBe('Bitpanda (Sebastian Schmidt)');

    const ledgerRows = [
      {
        'Operation Date': '2025-06-03 18:49:18',
        'Status': 'Confirmed',
        'Currency Ticker': 'ATOM',
        'Operation Type': 'DELEGATE',
        'Operation Amount': '0.015213',
        'Operation Fees': '0.015213',
        'Account Name': 'Cosmos',
        'Countervalue Value': '0.05',
      },
      {
        'Operation Date': '2025-06-03 18:50:00',
        'Status': 'Confirmed',
        'Currency Ticker': 'ETH',
        'Operation Type': 'OUT',
        'Operation Amount': '-0.5',
        'Operation Fees': '0.001',
        'Account Name': 'Ethereum',
        'Countervalue Value': '1500.00',
      },
    ];
    const ledgerTxs = CSVParser.parseLedger(ledgerRows);
    expect(ledgerTxs).toHaveLength(2);
    expect(ledgerTxs[0].type).toBe('FEE');
    expect(ledgerTxs[0].feeEur).toBe(0);
    expect(ledgerTxs[1].type).toBe('TRANSFER_OUT');
    expect(ledgerTxs[1].feeEur).toBeCloseTo(3.0, 2); // 0.001 ETH * (1500 / 0.5) EUR/ETH
  });

});

