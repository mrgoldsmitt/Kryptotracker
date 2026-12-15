import Papa from 'papaparse';
import type { Transaction } from './db';

// Known token renames/migrations: map old names → canonical current names
// This ensures FIFO pools match across historical buys (old name) and recent sells (new name)
const ASSET_ALIASES: Record<string, string> = {
  'MATIC': 'POL',      // Polygon MATIC → POL migration (Sep 2024)
  'RENDER': 'RNDR',    // Render Token rebrand variations
  'CGLD': 'CELO',      // Celo old ticker
  'REP': 'REPV2',      // Augur migration
  'LOOM': 'LOOM',      // unchanged but sometimes aliased
  'GRT': 'GRT',        // unchanged
  'ETH2': 'ETH',       // Staked ETH2 → ETH (post-merge, Coinbase "Retail Eth2 Deprecation")
  'WETH': 'ETH',       // Wrapped ETH → ETH
  'STETH': 'ETH',      // Lido Staked ETH → ETH
};

/**
 * Normalizes asset names to handle token renames/migrations.
 * E.g., if someone bought MATIC and later sold POL, both are treated as POL.
 */
const normalizeAssetName = (asset: string): string => {
  const upper = asset.toUpperCase().trim();
  return ASSET_ALIASES[upper] || upper;
};

// Deterministic ID generator to prevent duplicate transactions on multiple imports
const generateDeterministicId = (
  exchange: string,
  timestamp: string,
  type: string,
  asset: string,
  amount: number,
  priceEur: number,
  feeEur: number,
  index: number
): string => {
  const cleanExchange = (exchange || 'Unknown').trim();
  const cleanTimestamp = (timestamp || '').trim();
  const cleanType = type || 'BUY';
  const cleanAsset = (asset || '').trim().toUpperCase();
  
  const rawStr = `${cleanExchange}_${cleanTimestamp}_${cleanType}_${cleanAsset}_${amount}_${priceEur}_${feeEur}_${index}`;
  let hash = 0;
  for (let i = 0; i < rawStr.length; i++) {
    const char = rawStr.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  
  const hashPart = Math.abs(hash).toString(36);
  const exchangePrefix = cleanExchange.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 10);
  return `tx_${exchangePrefix}_${hashPart}_${index}`;
};


// Robust number parser for localized CSV numbers (e.g. € 71.07950564, 12,34, or with corrupt symbols)
const parseSafeFloat = (str: string, isGerman?: boolean): number => {
  if (!str) return 0;
  let clean = str.replace(/[^0-9.,-]/g, '').trim();
  if (!clean) return 0;
  
  if (clean.includes(',') && clean.includes('.')) {
    const commaIdx = clean.indexOf(',');
    const dotIdx = clean.indexOf('.');
    if (commaIdx > dotIdx) {
      // German style: Remove dots, replace comma with dot
      clean = clean.replace(/\./g, '').replace(/,/g, '.');
    } else {
      // English style: Remove commas
      clean = clean.replace(/,/g, '');
    }
  } else if (clean.includes(',')) {
    if (isGerman) {
      // In German locale, comma is always the decimal separator
      clean = clean.replace(/,/g, '.');
    } else {
      const parts = clean.split(',');
      if (parts.length === 2) {
        const decimals = parts[1];
        if (decimals.length === 1 || decimals.length === 2 || decimals.length > 3) {
          clean = clean.replace(/,/g, '.');
        } else {
          clean = clean.replace(/,/g, '');
        }
      } else {
        clean = clean.replace(/,/g, '');
      }
    }
  }
  
  const val = parseFloat(clean);
  return isNaN(val) ? 0 : val;
};

// Robust date parser for different time formats and UTC offsets to prevent iOS/Safari "Invalid Date"
const parseSafeDate = (dateStr: string): string => {
  let clean = dateStr.trim();
  
  if (clean.toLowerCase().endsWith(' utc')) {
    clean = clean.substring(0, clean.length - 4).trim() + 'Z';
  }
  
  if (clean.includes(' ') && !clean.includes('T')) {
    const parts = clean.split(' ');
    if (parts.length === 2 && parts[0].includes('-') && parts[1].includes(':')) {
      let timePart = parts[1];
      let tzPart = '';
      if (timePart.endsWith('Z')) {
        timePart = timePart.slice(0, -1);
        tzPart = 'Z';
      }
      clean = `${parts[0]}T${timePart}${tzPart}`;
    }
  }
  
  try {
    const d = new Date(clean);
    if (!isNaN(d.getTime())) {
      return d.toISOString();
    }
  } catch (e) {}
  
  try {
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      return d.toISOString();
    }
  } catch (e) {}

  return new Date().toISOString();
};

export interface ParsedCSVData {
  headers: string[];
  rows: Record<string, string>[];
  metadata?: {
    userName?: string;
    userId?: string;
    rawUserLine?: string;
  };
}

export class CSVParser {
  /**
   * Universal helper to determine transaction type based on raw string from various CSV formats.
   */
  public static determineTransactionType(rawType: string, fallback: Transaction['type'] = 'BUY'): Transaction['type'] {
    const cleanType = rawType.toUpperCase().trim();
    
    if (
      cleanType.includes('SELL') || 
      cleanType.includes('VERKAUF') || 
      cleanType.includes('AUSGANG') || 
      cleanType.includes('VERKAUFT')
    ) {
      return 'SELL';
    }
    
    if (
      cleanType.includes('BUY') || 
      cleanType.includes('KAUF') || 
      cleanType.includes('GEKAUFT')
    ) {
      return 'BUY';
    }
    
    if (
      cleanType.includes('STAKING') || 
      cleanType.includes('REWARD') || 
      cleanType.includes('INTEREST') || 
      cleanType.includes('ZINSEN') ||
      cleanType.includes('POOL') ||
      cleanType.includes('STAKE') ||
      cleanType.includes('BELOHNUNG') ||
      cleanType.includes('CASHBACK')
    ) {
      return 'STAKING';
    }
    
    if (cleanType.includes('AIRDROP')) {
      return 'AIRDROP';
    }
    
    if (
      cleanType.includes('SEND') || 
      cleanType.includes('SENDEN') || 
      cleanType.includes('OUT') || 
      cleanType.includes('WITHDRAWAL') || 
      cleanType.includes('WITHDRAW') || 
      cleanType.includes('AUSZAHLUNG') || 
      cleanType.includes('ABHEBUNG') || 
      cleanType.includes('ENTNAHME') || 
      cleanType.includes('AUSGEHEND') || 
      cleanType.includes('SENDING') ||
      cleanType.includes('GESENDET')
    ) {
      return 'TRANSFER_OUT';
    }
    
    if (
      cleanType.includes('RECEIVE') || 
      cleanType.includes('EMPFANGEN') || 
      cleanType.includes('DEPOSIT') || 
      cleanType.includes('EINZAHLUNG') || 
      cleanType.includes('EINGEHEND') || 
      cleanType.includes('RECEIVING') ||
      cleanType === 'IN' ||
      cleanType.startsWith('IN ') ||
      cleanType.endsWith(' IN') ||
      cleanType.includes('INCOMING') ||
      cleanType.includes('ERHALTEN')
    ) {
      return 'TRANSFER_IN';
    }
    
    return fallback;
  }

  /**
   * Helper to parse CSV using Papaparse synchronously/asynchronously.
   */
  public static parseRawCSV(fileContent: string): Promise<ParsedCSVData> {
    return new Promise((resolve, reject) => {
      let csvContentToParse = fileContent;
      let metadata: ParsedCSVData['metadata'] = undefined;

      const lines = fileContent.split(/\r?\n/);
      let headerLineIndex = -1;
      let userName = '';
      let userId = '';
      let rawUserLine = '';

      // Check if this looks like a Coinbase CSV with metadata at the top
      const hasTransactionsHeader = lines.slice(0, 5).some(line => line.trim().toLowerCase().startsWith('transactions'));
      const userLine = lines.slice(0, 5).find(line => line.trim().toLowerCase().startsWith('user,'));

      // Check if this looks like a Bitpanda CSV with metadata at the top
      const isBitpanda = lines.slice(0, 10).some(line => {
        const lower = line.toLowerCase();
        return lower.includes('venue: bitpanda') || lower.includes('reported by bitpanda');
      });

      if (isBitpanda) {
        // Extract userName from Line 2 (index 1) - e.g. "Sebastian Schmidt, 1989-08-26"
        if (lines.length > 1) {
          const parts = lines[1].split(',');
          userName = parts[0].replace(/^"+|"+$/g, '').trim();
        }
        // Extract userId from Line 3 (index 2) - e.g. "s_schmidt@outlook.de"
        if (lines.length > 2) {
          userId = lines[2].replace(/^"+|"+$/g, '').trim();
        }
        metadata = {
          userName,
          userId,
          rawUserLine: lines.slice(1, 3).map(l => l.trim()).join(' | ')
        };

        // Find the actual header line for the transaction table
        for (let i = 0; i < Math.min(lines.length, 15); i++) {
          const lowerLine = lines[i].toLowerCase();
          if (lowerLine.includes('transaction id') && lowerLine.includes('timestamp')) {
            headerLineIndex = i;
            break;
          }
        }

        if (headerLineIndex !== -1) {
          csvContentToParse = lines.slice(headerLineIndex).join('\n');
        }
      } else if (hasTransactionsHeader || userLine) {
        if (userLine) {
          rawUserLine = userLine.trim();
          const parts = userLine.split(',');
          if (parts.length >= 2) {
            userName = parts[1].trim();
          }
          if (parts.length >= 3) {
            userId = parts[2].trim();
          }
          metadata = {
            userName,
            userId,
            rawUserLine
          };
        }

        // Find the actual header line for the transaction table
        for (let i = 0; i < Math.min(lines.length, 15); i++) {
          const lowerLine = lines[i].toLowerCase();
          if (lowerLine.includes('timestamp') && (lowerLine.includes('transaction type') || lowerLine.includes('asset') || lowerLine.includes('quantity transacted'))) {
            headerLineIndex = i;
            break;
          }
        }

        if (headerLineIndex !== -1) {
          // If the header row has single commas but data rows have double commas, collapse double commas in the whole CSV
          const headerLine = lines[headerLineIndex];
          const sampleDataLine = lines.slice(headerLineIndex + 1).find(line => line.trim().length > 0 && !line.trim().toLowerCase().startsWith('user,') && !line.trim().toLowerCase().startsWith('transactions'));
          if (headerLine && sampleDataLine) {
            const headerCommas = (headerLine.match(/,/g) || []).length;
            const dataCommas = (sampleDataLine.match(/,/g) || []).length;
            if (dataCommas > headerCommas && sampleDataLine.includes(',,')) {
              for (let i = headerLineIndex; i < lines.length; i++) {
                lines[i] = lines[i].replace(/,+/g, ',');
              }
            }
          }
          csvContentToParse = lines.slice(headerLineIndex).join('\n');
        }
      }

      Papa.parse<Record<string, string>>(csvContentToParse.trim(), {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
          if (results.errors.length > 0 && results.data.length === 0) {
            reject(new Error(results.errors[0].message));
          } else {
            resolve({
              headers: results.meta.fields || [],
              rows: results.data as Record<string, string>[],
              metadata,
            });
          }
        },
        error: (error: any) => {
          reject(error);
        },
      });
    });
  }

  /**
   * Identifies the format automatically based on headers.
   */
  public static detectExchangeFormat(headers: string[]): 'COINBASE' | 'BITVAVO' | 'BITPANDA' | 'LEDGER' | 'ANYCOIN' | 'BISON' | 'BINANCE' | 'GENERIC' {
    const headersStr = headers.map(h => h.toLowerCase().trim());
    
    // Ledger Live check: typically contains 'operation date', 'currency ticker', 'operation type', 'operation amount'
    if (headersStr.includes('operation date') && headersStr.includes('operation type') && (headersStr.includes('currency ticker') || headersStr.includes('currency')) && headersStr.includes('operation amount')) {
      return 'LEDGER';
    }

    // Anycoin Direct check: contains 'auftragstyp' + Anycoin-specific columns
    const hasAnycoinType = headersStr.some(h => h.includes('auftragstyp') || h.includes('ordertype'));
    const hasAnycoinCurrency = headersStr.some(h => 
      h.includes('von-w') || h.includes('von w') ||
      h.includes('bis-w') || h.includes('bis w') ||
      h.includes('stü-w') || h.includes('stü w') || h.includes('stk-w') || h.includes('stk w') ||
      h.includes('naar-valuta') || h.includes('van-valuta')
    );
    const hasAnycoinAmount = headersStr.some(h => 
      h.includes('von-betrag') || h.includes('von betrag') ||
      h.includes('bis-betrag') || h.includes('bis betrag') ||
      h.includes('stü betrag') || h.includes('stk betrag') || h.includes('stü-betrag') || h.includes('stk-betrag') ||
      h.includes('naar-bedrag') || h.includes('van-bedrag')
    );
    const hasAnycoinFunds = headersStr.some(h => h.includes('funds source') || h.includes('funds dest') || h.includes('funds kask'));
    if (hasAnycoinType && (hasAnycoinCurrency || hasAnycoinAmount || hasAnycoinFunds)) {
      return 'ANYCOIN';
    }

    // Coinbase check: typically contains 'quantity transacted' or 'spot price at transaction'
    if (headersStr.includes('quantity transacted') || headersStr.includes('subtotal') || headersStr.includes('spot price at transaction')) {
      return 'COINBASE';
    }

    // Bitvavo check: contains 'timezone', 'date', 'time', 'currency', 'quote currency', 'fee currency' OR legacy contains 'currency', 'fee', 'date', 'time'
    const isNewBitvavo = headersStr.includes('timezone') && headersStr.includes('date') && headersStr.includes('time') && headersStr.includes('currency');
    const isLegacyBitvavo = headersStr.includes('currency') && headersStr.includes('fee') && (headersStr.includes('value') || headersStr.includes('price')) && headersStr.includes('date') && headersStr.includes('time');
    if (isNewBitvavo || isLegacyBitvavo) {
      return 'BITVAVO';
    }

    // Bison check: contains 'transaction type' + 'eur (amount)' + 'asset (amount)'
    const hasBisonEur = headersStr.some(h => h.includes('eur (amount)') || h.includes('eur(amount)'));
    const hasBisonAssetAmt = headersStr.some(h => h.includes('asset (amount)') || h.includes('asset(amount)'));
    const hasBisonType = headersStr.includes('transaction type');
    if (hasBisonType && hasBisonEur && hasBisonAssetAmt) {
      return 'BISON';
    }

    // Bitpanda check: typically contains 'transaction type', 'asset', 'fee', 'fiat amount'
    if (headersStr.includes('fiat amount') || headersStr.includes('fiat') || headersStr.includes('amount fiat') || (headersStr.includes('asset') && headersStr.includes('transaction type') && (headersStr.includes('amount fiat') || headersStr.includes('amount asset')))) {
      return 'BITPANDA';
    }

    // Binance check: contains 'time', 'pair', 'side', 'executed' OR 'user id', 'operation', 'change'
    if ((headersStr.includes('pair') && headersStr.includes('side') && headersStr.includes('executed')) ||
        (headersStr.includes('operation') && headersStr.includes('coin') && headersStr.includes('change'))) {
      return 'BINANCE';
    }

    return 'GENERIC';
  }

  /**
   * Ledger Live Parser
   */
  public static parseLedger(rows: Record<string, string>[]): Transaction[] {
    const txs: Transaction[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const timestamp = row['Operation Date'] || row['operation date'];
      const rawType = (row['Operation Type'] || row['operation type'] || '').toUpperCase();
      const asset = row['Currency Ticker'] || row['currency ticker'] || row['Currency'] || row['currency'];
      const rawAmount = row['Operation Amount'] || row['operation amount'];
      const rawFee = row['Operation Fees'] || row['operation fees'] || row['Fees'] || row['fees'];
      const accountName = row['Account Name'] || row['account name'] || '';

      if (!timestamp || !asset || !rawAmount) continue;

      const rawAmountNum = parseFloat(rawAmount);
      if (isNaN(rawAmountNum)) continue;

      const amount = Math.abs(rawAmountNum);
      const rawFeeParsed = Math.abs(parseFloat((rawFee || '0').replace(/[^0-9.-]+/g, '')));
      const rawFeeCrypto = isNaN(rawFeeParsed) ? 0 : rawFeeParsed;

      // Countervalue parser
      const rawFiat = row['Countervalue Value'] || row['countervalue value'] || 
                     row['Countervalue Amount'] || row['countervalue amount'] || 
                     row['Operation Value'] || row['operation value'] || 
                     row['Countervalue at Operation Date'] || row['countervalue at operation date'] || '0';
      const parsedPriceEur = Math.abs(parseFloat(rawFiat.replace(/[^0-9.-]+/g, '')));
      const priceEur = isNaN(parsedPriceEur) ? 0 : parsedPriceEur;

      // Ledger Live logs pure fee operations (e.g. FEES, Cosmos DELEGATE/VOTE, Base contract calls)
      // with positive Operation Amount === Operation Fees. Treat those as FEE outflows instead of TRANSFER_IN.
      const isFeeOnlyOp =
        rawType === 'FEES' ||
        rawType === 'FEE' ||
        (rawFeeCrypto > 0 &&
          Math.abs(amount - rawFeeCrypto) <= 1e-9 &&
          (rawType.includes('DELEGATE') ||
            rawType.includes('VOTE') ||
            rawType.includes('OPT') ||
            rawType.includes('CONTRACT') ||
            rawType.includes('FEE')));

      // Map Ledger types to our internal transaction types
      const type: Transaction['type'] = isFeeOnlyOp
        ? 'FEE'
        : CSVParser.determineTransactionType(
            rawType,
            rawAmountNum < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN'
          );

      // Operation Fees in Ledger CSVs are denominated in the asset unit; convert to EUR when countervalue exists.
      const feeEur = !isFeeOnlyOp && rawFeeCrypto > 0 && amount > 0 && priceEur > 0
        ? (rawFeeCrypto * priceEur) / amount
        : 0;

      const exchangeName = accountName ? `Ledger Live (${accountName})` : 'Ledger Live';

      txs.push({
        id: generateDeterministicId(exchangeName, timestamp, type, asset, amount, priceEur, feeEur, i),
        timestamp: new Date(timestamp).toISOString(),
        type,
        asset: normalizeAssetName(asset),
        amount,
        priceEur,
        feeEur,
        exchange: exchangeName,
      });
    }

    return txs;
  }


  /**
   * Coinbase Parser
   */
  public static parseCoinbase(rows: Record<string, string>[], metadata?: ParsedCSVData['metadata']): Transaction[] {
    const txs: Transaction[] = [];
    const exchangeName = metadata?.userName ? `Coinbase (${metadata.userName})` : 'Coinbase';

    // Detect German locale based on transaction types
    const isGerman = rows.some(row => {
      const type = (row['Transaction Type'] || row['transaction type'] || '').toLowerCase();
      return type.includes('konvertier') || 
             type.includes('kauf') || 
             type.includes('verkauf') || 
             type.includes('gesendet') || 
             type.includes('erhalten') || 
             type.includes('belohnung') ||
             type.includes('zinsen');
    });

    // === DIAGNOSTIC: Collect all unique raw transaction types for debugging ===
    const uniqueTypes = new Set<string>();
    const skippedRows: { type: string; asset: string; notes: string; reason: string }[] = [];
    for (const row of rows) {
      const type = (row['Transaction Type'] || row['transaction type'] || '').trim();
      if (type) uniqueTypes.add(type);
    }

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const timestamp = row['Timestamp'] || row['timestamp'];
      const rawType = (row['Transaction Type'] || row['transaction type'] || '').toUpperCase();
      const asset = row['Asset'] || row['asset'];
      const rawQuantity = row['Quantity Transacted'] || row['quantity transacted'];
      const rawSubtotal = row['Subtotal'] || row['subtotal'];
      const rawTotal = row['Total (inclusive of fees and/or spread)'] || 
                       row['total (inclusive of fees and/or spread)'] || 
                       row['Total (inclusive of fees)'] || 
                       row['total (inclusive of fees)'];
      const rawFee = row['Fees and/or Spread'] || 
                     row['fees and/or spread'] || 
                     row['Fees'] || 
                     row['fees'];

      if (!timestamp || !asset || !rawQuantity) continue;

      const amountRaw = parseSafeFloat(rawQuantity, isGerman);
      if (amountRaw === 0) continue;

      const amount = Math.abs(amountRaw);
      const priceEur = Math.abs(parseSafeFloat(rawSubtotal || rawTotal || '0', isGerman));
      const feeEur = Math.abs(parseSafeFloat(rawFee || '0', isGerman));

      let type = CSVParser.determineTransactionType(rawType, 'BUY');

      // Track if this is a conversion that needs a synthetic BUY
      let syntheticConvertBuy: { asset: string; amount: number; priceEur: number } | null = null;

      // === Coinbase-specific type overrides ===
      // 1. Convert/Swap/Trade: direction based on sign of quantity
      const isConversion = (
        rawType.includes('CONVERT') || 
        rawType.includes('KONVERTIER') || 
        rawType.includes('SWAP') || 
        rawType.includes('TAUSCH') ||
        rawType.includes('TRADE')
      );

      if (isConversion) {
        type = amountRaw < 0 ? 'SELL' : 'BUY';

        // If this is the SELL side of a conversion, parse Notes for the receiving asset
        // Coinbase often only exports the sell side of conversions!
        // Notes formats:
        //   EN: "Converted 0.00633050 ETH to 38.06930400 XRP"
        //   DE: "0,00633050 ETH in 38,06930400 XRP konvertiert"
        //   DE: "Konvertiert 0,00633050 ETH in 38,06930400 XRP"
        if (amountRaw < 0) {
          const notesRaw = row['Notes'] || row['notes'] || '';
          // Try English pattern: "Converted X.XX ASSET to Y.YY ASSET"
          let match = notesRaw.match(/(?:Converted|Convert)\s+[\d.,]+\s+\w+\s+to\s+([\d.,]+)\s+(\w+)/i);
          // Try German pattern: "X,XX ASSET in Y,YY ASSET konvertiert" or "Konvertiert X ASSET in Y ASSET"
          if (!match) {
            match = notesRaw.match(/[\d.,]+\s+\w+\s+in\s+([\d.,]+)\s+(\w+)/i);
          }
          // Try generic: "to Y.YY ASSET" or "in Y,YY ASSET"
          if (!match) {
            match = notesRaw.match(/(?:to|in|nach|→)\s+([\d.,]+)\s+(\w+)/i);
          }

          if (match) {
            const destAmount = parseSafeFloat(match[1], isGerman);
            const destAsset = match[2].trim().toUpperCase();
            const FIAT = ['EUR', 'USD', 'GBP', 'CHF'];

            if (destAmount > 0 && destAsset && !FIAT.includes(destAsset)) {
              syntheticConvertBuy = {
                asset: destAsset,
                amount: destAmount,
                priceEur: priceEur, // The EUR value of the conversion
              };
            }
          }
        }
      }
      // 2. Card Spend: spending crypto via Coinbase Card = taxable sale (§ 23 EStG)
      else if (rawType.includes('CARD SPEND') || rawType.includes('KARTENZAHLUNG') || rawType.includes('CARD')) {
        type = 'SELL';
      }
      // 3. Retail Simple Dust: Coinbase sweeps tiny leftover amounts = disposal
      else if (rawType.includes('DUST')) {
        type = amountRaw < 0 ? 'SELL' : 'BUY';
      }
      // 4. Retail Eth2 Deprecation / token migration: treat as conversion
      else if (rawType.includes('DEPRECATION') || rawType.includes('MIGRATION')) {
        type = amountRaw < 0 ? 'SELL' : 'BUY';
      }
      // 5. Retail Simple Price Improvement: rebate/refund from Coinbase
      else if (rawType.includes('PRICE IMPROVEMENT') || rawType.includes('PREISVERBESSERUNG')) {
        type = amountRaw < 0 ? 'SELL' : 'BUY';
      }
      // 6. Internal Transfers (e.g. Staking Transfer, Unstaking Transfer)
      else if (
        rawType.includes('TRANSFER') || 
        rawType.includes('ÜBERTRAG') || 
        rawType.includes('UMBUCHUNG') || 
        rawType.includes('UNSTAKE') || 
        rawType.includes('UNSTAKING')
      ) {
        type = amountRaw < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN';
      }

      // Check if it's an internal transfer (e.g., between Coinbase Vault, Staking, etc.)
      const notesVal = (row['Notes'] || row['notes'] || '').toLowerCase();
      const typeVal = rawType.toLowerCase();
      const isInternal = 
        notesVal.includes('vault') || typeVal.includes('vault') ||
        notesVal.includes('tresor') || typeVal.includes('tresor') ||
        notesVal.includes('stake') || typeVal.includes('stake') ||
        notesVal.includes('intern') || typeVal.includes('intern') ||
        notesVal.includes('übertrag') || typeVal.includes('übertrag') ||
        notesVal.includes('umbuchung') || typeVal.includes('umbuchung');

      if ((type === 'TRANSFER_OUT' || type === 'TRANSFER_IN') && isInternal) {
        // Skip internal transfers to keep balances correct and avoid phantom outflows
        skippedRows.push({ type: rawType, asset, notes: notesVal, reason: 'isInternal' });
        continue;
      }

      // Normalize asset name (handle token renames like MATIC→POL, RENDER→RNDR)
      const normalizedAsset = normalizeAssetName(asset);

      txs.push({
        id: generateDeterministicId(exchangeName, timestamp, type, normalizedAsset, amount, isNaN(priceEur) ? 0 : priceEur, isNaN(feeEur) ? 0 : feeEur, i),
        timestamp: parseSafeDate(timestamp),
        type,
        asset: normalizedAsset,
        amount,
        priceEur: isNaN(priceEur) ? 0 : priceEur,
        feeEur: isNaN(feeEur) ? 0 : feeEur,
        exchange: exchangeName,
        notes: row['Notes'] || row['notes'] || undefined,
      });

      // === Generate synthetic BUY for the receiving side of a conversion ===
      if (syntheticConvertBuy) {
        const destNormalized = normalizeAssetName(syntheticConvertBuy.asset);
        const synthTimestamp = parseSafeDate(timestamp);
        const synthId = generateDeterministicId(
          exchangeName, timestamp, 'BUY', destNormalized,
          syntheticConvertBuy.amount, syntheticConvertBuy.priceEur, 0, i + 90000
        );
        txs.push({
          id: synthId,
          timestamp: synthTimestamp,
          type: 'BUY',
          asset: destNormalized,
          amount: syntheticConvertBuy.amount,
          priceEur: syntheticConvertBuy.priceEur,
          feeEur: 0,
          exchange: exchangeName,
          notes: `Synthetischer Kauf aus Konvertierung: ${row['Notes'] || row['notes'] || ''}`,
        });
        console.log(`[Coinbase Parser] Synthetic BUY generated: +${syntheticConvertBuy.amount.toFixed(8)} ${destNormalized} from conversion of ${normalizedAsset}`);
      }
    }

    // Compact summary log
    console.log(`[Coinbase Parser] ${exchangeName}: ${rows.length} rows → ${txs.length} txs, ${skippedRows.length} skipped`);

    return txs;
  }

  /**
   * Bitvavo Parser
   */
  public static parseBitvavo(rows: Record<string, string>[]): Transaction[] {
    const txs: Transaction[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const date = row['Date'] || row['date'];
      const time = row['Time'] || row['time'];
      const rawType = (row['Type'] || row['type'] || '').toUpperCase();
      const asset = row['Currency'] || row['currency'] || row['Asset'] || row['asset'];
      const rawAmount = row['Amount'] || row['amount'];
      const rawPrice = row['Quote Price'] || row['quote price'] || row['Price'] || row['price'];
      const rawFee = row['Fee amount'] || row['fee amount'] || row['Fee'] || row['fee'];

      if (!date || !asset || !rawAmount) continue;

      const timestamp = new Date(`${date}T${time || '00:00:00'}Z`).toISOString();
      const amount = Math.abs(parseSafeFloat(rawAmount));
      
      // Calculate EUR price using Received/Paid amount or unit price fallback
      let priceEur = 0;
      const recAmount = parseSafeFloat(row['Received / Paid Amount'] || row['received / paid amount'] || '0');
      const recCurr = (row['Received / Paid Currency'] || row['received / paid currency'] || '').toUpperCase();
      const quoteCurr = (row['Quote Currency'] || row['quote currency'] || '').toUpperCase();
      
      if (recAmount !== 0 && (recCurr === 'EUR' || quoteCurr === 'EUR')) {
        priceEur = Math.abs(recAmount);
      } else {
        const priceVal = amount * parseSafeFloat(rawPrice || '0');
        priceEur = Math.abs(isNaN(priceVal) ? 0 : priceVal);
      }

      const rawFeeAmount = Math.abs(parseSafeFloat(rawFee || '0'));
      const feeCurr = (row['Fee currency'] || row['fee currency'] || '').trim().toUpperCase();
      let feeEur = 0;
      let notes: string | undefined;

      if (rawFeeAmount > 0) {
        if (!feeCurr || feeCurr === 'EUR') {
          feeEur = rawFeeAmount;
        } else if (feeCurr === asset.trim().toUpperCase() && quoteCurr === 'EUR') {
          const unitPrice = Math.abs(parseSafeFloat(rawPrice || '0'));
          if (unitPrice > 0) {
            feeEur = rawFeeAmount * unitPrice;
          } else {
            notes = `Gebühr in ${feeCurr}: ${rawFeeAmount} (kein EUR-Kurs verfügbar)`;
          }
        } else {
          notes = `Gebühr in ${feeCurr}: ${rawFeeAmount} (nicht in EUR umgerechnet)`;
        }
      }

      const type = CSVParser.determineTransactionType(rawType, 'BUY');

      txs.push({
        id: generateDeterministicId('Bitvavo', timestamp, type, asset, amount, isNaN(priceEur) ? 0 : priceEur, isNaN(feeEur) ? 0 : feeEur, i),
        timestamp,
        type,
        asset: normalizeAssetName(asset),
        amount,
        priceEur: isNaN(priceEur) ? 0 : priceEur,
        feeEur: isNaN(feeEur) ? 0 : feeEur,
        exchange: 'Bitvavo',
        ...(notes ? { notes } : {}),
      });
    }

    return txs;
  }

  /**
   * Bitpanda Parser
   */
  public static parseBitpanda(rows: Record<string, string>[], metadata?: ParsedCSVData['metadata']): Transaction[] {
    const txs: Transaction[] = [];
    const exchangeName = metadata?.userName ? `Bitpanda (${metadata.userName})` : 'Bitpanda';

    // Helper to robustly get values ignoring header casing and leading/trailing spaces
    const getVal = (row: Record<string, string>, possibleKeys: string[]): string => {
      const rowKeys = Object.keys(row);
      for (const k of possibleKeys) {
        const exactMatch = rowKeys.find(rk => rk.trim().toLowerCase() === k.trim().toLowerCase());
        if (exactMatch) return row[exactMatch];
      }
      return '';
    };

    // === PASS 1: Identify Bitpanda Credit / Leverage transactions by Timestamp + Order Suffix ===
    // Credit/Leverage transactions are composite orders. They contain EURCV activity 
    // AND crypto activity sharing the exact same timestamp AND the same Order Suffix.
    // The Order Suffix is the last 6 characters of the first block of the Transaction ID.
    // These trades are CFDs or margin loans internal to Bitpanda, not real spot crypto holdings.
    const creditKeys = new Set<string>();
    for (const row of rows) {
      const asset = getVal(row, ['Asset', 'Currency']).toUpperCase().trim();
      if (asset === 'EURCV') {
        const ts = getVal(row, ['Timestamp', 'Date']);
        const id = getVal(row, ['Transaction ID']);
        if (ts && id && id.includes('-')) {
          const block = id.split('-')[0];
          const suffix = block.length >= 6 ? block.slice(-6) : block;
          creditKeys.add(`${ts}_${suffix}`);
        }
      }
    }

    // Fiat currencies to skip entirely (but NOT USDC/USDT - those are real crypto)
    const FIAT_SKIP = ['EUR', 'USD', 'GBP', 'CHF', 'EURCV'];

    let skippedNonCrypto = 0;
    let skippedFiat = 0;
    let skippedCredit = 0;

    // === PASS 2: Parse transactions, skipping credit-internal ones ===
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const timestamp = getVal(row, ['Timestamp', 'Date']);
      const rawType = getVal(row, ['Transaction Type', 'Type']).toUpperCase();
      let asset = getVal(row, ['Asset', 'Currency']);
      let rawAmount = getVal(row, ['Amount Asset', 'Amount']);
      const fiat = getVal(row, ['Fiat']);
      const rawFiat = getVal(row, ['Amount Fiat', 'Fiat Amount', 'Subtotal']);
      const rawFee = getVal(row, ['Fee', 'Fee Fiat']);
      const assetClass = getVal(row, ['Asset class']).toLowerCase();
      const txId = getVal(row, ['Transaction ID']);

      if (!timestamp) continue;

      // Skip non-crypto asset classes (Stocks, Metals, Fiat)
      if (assetClass && assetClass !== 'cryptocurrency' && assetClass !== 'crypto') {
        skippedNonCrypto++;
        continue;
      }

      // Handle fiat deposits/withdrawals where crypto Asset/Amount is empty/'-'
      if (!asset || asset.trim() === '-') {
        asset = fiat || 'EUR';
      }
      if (!rawAmount || rawAmount.trim() === '-') {
        rawAmount = rawFiat || '0';
      }

      if (!asset || !rawAmount) continue;

      const assetUpper = asset.toUpperCase().trim();

      // Skip fiat-like currencies
      if (FIAT_SKIP.includes(assetUpper)) {
        skippedFiat++;
        continue;
      }

      const amount = Math.abs(parseSafeFloat(rawAmount));
      const priceEur = Math.abs(parseSafeFloat(rawFiat));
      const feeEur = Math.abs(parseSafeFloat(rawFee));

      if (amount === 0) continue;

      // === Bitpanda Credit / Leverage detection ===
      // Check if this transaction shares the exact same timestamp and 6-character suffix 
      // with a EURCV transaction. If so, it's the margin leg of a leverage trade, or 
      // an auto-sold profit leg. We skip it to keep the spot portfolio accurate.
      let isCredit = false;
      if (txId && txId.includes('-')) {
        const block = txId.split('-')[0];
        const suffix = block.length >= 6 ? block.slice(-6) : block;
        isCredit = creditKeys.has(`${timestamp}_${suffix}`);
      }

      if (isCredit) {
        skippedCredit++;
        continue;
      }

      // Determine transaction type
      let type: Transaction['type'];

      if (rawType === 'BUY') {
        type = 'BUY';
      } else if (rawType === 'SELL') {
        type = 'SELL';
      } else if (rawType === 'TRANSFER') {
        // Legitimate internal transfers (not part of leverage)
        type = 'BUY';
      } else if (rawType === 'DEPOSIT') {
        type = 'TRANSFER_IN';
      } else if (rawType === 'WITHDRAWAL') {
        type = 'TRANSFER_OUT';
      } else {
        type = CSVParser.determineTransactionType(rawType, 'BUY');
      }

      txs.push({
        id: generateDeterministicId(exchangeName, timestamp, type, asset, amount, isNaN(priceEur) ? 0 : priceEur, isNaN(feeEur) ? 0 : feeEur, i),
        timestamp: parseSafeDate(timestamp),
        type,
        asset: normalizeAssetName(asset),
        amount,
        priceEur: isNaN(priceEur) ? 0 : priceEur,
        feeEur: isNaN(feeEur) ? 0 : feeEur,
        exchange: exchangeName,
      });
    }

    console.log(`[Bitpanda Parser] ${exchangeName}: ${rows.length} rows → ${txs.length} txs (skipped: ${skippedFiat} fiat, ${skippedCredit} credit/leverage, ${skippedNonCrypto} non-crypto)`);
    return txs;
  }

  /**
   * Anycoin Direct Parser
   * Handles Anycoin Direct CSV exports (semicolon-separated, German number format).
   *
   * Exact CSV headers:
   *   Datum (jjjj-mm-tt);Uhrzeit;Auftragstyp;Transaktions ID;Funds source;Funds destination;
   *   Von-Währung;Von-Betrag;Bis-Währung;Bis-Betrag;Status der Bestellung;Servicegebühr;
   *   Rabatt;Vom Netzentgelt;Zum Netzentgelt;Zahlungsgebühr;Verwendete Kredite;Erstattungsbetrag
   *
   * Order types: DepositBuy, WithdrawSell, VaultSwap, VaultAdjustment, VaultGift, FiatWithdraw
   */
  public static parseAnycoin(rows: Record<string, string>[]): Transaction[] {
    const txs: Transaction[] = [];
    const exchangeName = 'Anycoin Direct';

    // Helper to robustly find a column value by partial header match (case-insensitive)
    const findCol = (row: Record<string, string>, partials: string[]): string => {
      const rowKeys = Object.keys(row);
      for (const partial of partials) {
        const match = rowKeys.find(k => k.toLowerCase().trim().includes(partial.toLowerCase()));
        if (match && row[match] != null) return row[match].trim();
      }
      return '';
    };

    if (rows.length > 0) {
      console.log('[Anycoin Parser] Detected headers:', Object.keys(rows[0]));
    }

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];

      const rawDate = findCol(row, ['datum', 'date']);
      const rawTime = findCol(row, ['uhrzeit', 'time']);
      const rawType = findCol(row, ['auftragstyp', 'ordertype', 'order type']).toUpperCase();
      const status = findCol(row, ['status der bestellung', 'status']).toLowerCase();

      if (!rawDate) continue;

      // Skip cancelled and refunded orders (pending orders are processed)
      if (status.includes('storniert') || status.includes('rstattung') || status.includes('cancel') || status.includes('refund')) {
        continue;
      }

      // Parse date (yyyy-mm-dd) + time (hh:mm:ss)
      let timestamp: string;
      try {
        const timeStr = rawTime || '00:00:00';
        timestamp = parseSafeDate(`${rawDate} ${timeStr}`);
      } catch {
        timestamp = parseSafeDate(rawDate);
      }

      // Read currencies and amounts (DE, EN & NL headers supported by detectExchangeFormat)
      const fromCurrency = findCol(row, ['von-währung', 'von währung', 'van-valuta', 'from currency', 'stü-währung', 'stk-währung']).toUpperCase();
      const fromAmountStr = findCol(row, ['von-betrag', 'von betrag', 'van-bedrag', 'from amount', 'stü-betrag', 'stk-betrag']);
      const toCurrency = findCol(row, ['bis-währung', 'bis währung', 'naar-valuta', 'to currency']).toUpperCase();
      const toAmountStr = findCol(row, ['bis-betrag', 'bis betrag', 'naar-bedrag', 'to amount']);

      // Fee from Servicegebühr / Service fee column
      const feeStr = findCol(row, ['servicegebühr', 'servicegeb', 'service fee', 'fee']);

      // Transaction ID and funds info
      const txId = findCol(row, ['transaktions id', 'transaktions-id']);
      const fundsSource = findCol(row, ['funds source']);
      const fundsDest = findCol(row, ['funds destination', 'funds dest']);

      // Parse amounts (German format: comma = decimal separator)
      const fromAmount = parseSafeFloat(fromAmountStr, true);
      const toAmount = parseSafeFloat(toAmountStr, true);
      const fee = parseSafeFloat(feeStr, true);

      // Fiat and stablecoins (EURC, USDC, USDT ≈ EUR/USD)
      const FIAT = ['EUR', 'USD', 'GBP', 'CHF'];
      const FIAT_LIKE = [...FIAT, 'EURC', 'USDC', 'USDT'];
      const isFiatLikeFrom = FIAT_LIKE.includes(fromCurrency);
      const isFiatLikeTo = FIAT_LIKE.includes(toCurrency);

      let type: Transaction['type'];
      let asset = '';
      let amount = 0;
      let priceEur = 0;
      let feeEur = 0;

      // Build notes for all transaction types
      const notes = [
        txId ? `TX: ${txId}` : '',
        fundsSource ? `Von: ${fundsSource}` : '',
        fundsDest ? `Nach: ${fundsDest}` : '',
      ].filter(Boolean).join(' | ') || undefined;

      if (rawType.includes('BUY')) {
        // DepositBuy / VaultBuy: EUR → Crypto
        type = 'BUY';
        asset = toCurrency;
        amount = Math.abs(toAmount);
        priceEur = Math.abs(fromAmount);
        feeEur = Math.abs(fee);
      } else if (rawType.includes('SELL')) {
        // WithdrawSell / DepositSell: Crypto → EUR
        type = 'SELL';
        asset = fromCurrency;
        amount = Math.abs(fromAmount);
        priceEur = Math.abs(toAmount);
        feeEur = Math.abs(fee);
      } else if (rawType.includes('SWAP')) {
        // VaultSwap: handle based on whether from/to is fiat-like
        if (isFiatLikeTo && !isFiatLikeFrom) {
          // Crypto → EURC/EUR = SELL (e.g. RENDER → EURC = Verkauf von RENDER)
          type = 'SELL';
          asset = fromCurrency;
          amount = Math.abs(fromAmount);
          priceEur = Math.abs(toAmount); // EURC amount ≈ EUR value
          feeEur = 0;
        } else if (isFiatLikeFrom && !isFiatLikeTo) {
          // EURC/EUR → Crypto = BUY (e.g. EURC → TRX = Kauf von TRX)
          type = 'BUY';
          asset = toCurrency;
          amount = Math.abs(toAmount);
          priceEur = Math.abs(fromAmount); // EURC amount ≈ EUR value
          feeEur = 0;
        } else if (!isFiatLikeFrom && !isFiatLikeTo) {
          // Crypto → Crypto (e.g. DOGE → RENDER, ETH → BTC)
          // German tax law: this is a disposal of from-currency + acquisition of to-currency
          // Create SELL of from-currency first
          if (fromCurrency && fromAmount > 0 && !FIAT_LIKE.includes(fromCurrency)) {
            txs.push({
              id: generateDeterministicId(exchangeName, timestamp, 'SELL', fromCurrency, Math.abs(fromAmount), 0, 0, i),
              timestamp,
              type: 'SELL',
              asset: normalizeAssetName(fromCurrency),
              amount: Math.abs(fromAmount),
              priceEur: 0, // EUR-Wert zum Zeitpunkt des Swaps unbekannt
              feeEur: 0,
              exchange: exchangeName,
              notes: notes ? `${notes} | Swap → ${toCurrency}` : `Swap → ${toCurrency}`,
            });
          }
          // Then set up BUY of to-currency (will be pushed below)
          type = 'BUY';
          asset = toCurrency;
          amount = Math.abs(toAmount);
          priceEur = 0; // EUR-Wert zum Zeitpunkt des Swaps unbekannt
          feeEur = 0;
        } else {
          // Both fiat-like (unlikely but safe): skip
          continue;
        }
      } else if (rawType.includes('ADJUSTMENT')) {
        // VaultAdjustment: token migration (e.g. RNDR → RENDER), skip
        continue;
      } else if (rawType.includes('GIFT')) {
        // VaultGift: free crypto received
        type = 'AIRDROP';
        asset = toCurrency || fromCurrency;
        amount = Math.abs(toAmount || fromAmount);
        priceEur = 0;
        feeEur = 0;
      } else if (rawType.includes('FIAT')) {
        // FiatWithdraw / FiatDeposit: EUR ↔ EUR, skip
        continue;
      } else if (rawType.includes('TRANSFER')) {
        const srcLower = fundsSource.toLowerCase();
        const dstLower = fundsDest.toLowerCase();
        if (srcLower.includes('vault') && dstLower.includes('vault')) {
          // Interne Vault-Umbuchung ohne Asset-Änderung überspringen
          continue;
        }
        const isOutflow =
          rawType.includes('OUT') ||
          rawType.includes('WITHDRAW') ||
          rawType.includes('SEND') ||
          (srcLower.includes('vault') && Boolean(dstLower) && !dstLower.includes('vault')) ||
          (!toCurrency && Boolean(fromCurrency));
        type = isOutflow ? 'TRANSFER_OUT' : 'TRANSFER_IN';
        asset = isOutflow ? (fromCurrency || toCurrency) : (toCurrency || fromCurrency);
        amount = isOutflow ? Math.abs(fromAmount || toAmount) : Math.abs(toAmount || fromAmount);
        priceEur = 0;
        feeEur = Math.abs(fee);
      } else {
        type = CSVParser.determineTransactionType(rawType, 'BUY');
        const isOut = type === 'SELL' || type === 'TRANSFER_OUT' || type === 'FEE';
        asset = isOut ? (fromCurrency || toCurrency) : (toCurrency || fromCurrency);
        amount = isOut ? Math.abs(fromAmount || toAmount) : Math.abs(toAmount || fromAmount);
        priceEur = isOut
          ? (isFiatLikeTo ? Math.abs(toAmount) : 0)
          : (isFiatLikeFrom ? Math.abs(fromAmount) : 0);
        feeEur = Math.abs(fee);
      }

      // Skip pure fiat / stablecoin transactions
      if (FIAT_LIKE.includes(asset)) continue;
      if (!asset || amount === 0) continue;

      txs.push({
        id: generateDeterministicId(exchangeName, timestamp, type, asset, amount, isNaN(priceEur) ? 0 : priceEur, isNaN(feeEur) ? 0 : feeEur, i),
        timestamp,
        type,
        asset: normalizeAssetName(asset),
        amount,
        priceEur: isNaN(priceEur) ? 0 : priceEur,
        feeEur: isNaN(feeEur) ? 0 : feeEur,
        exchange: exchangeName,
        notes,
      });
    }

    console.log(`[Anycoin Parser] ${rows.length} rows → ${txs.length} transactions`);
    return txs;
  }

  /**
   * Bison CSV Parser
   * Headers: Transaction type, Currency, Asset, Eur (amount), Asset (amount), Asset (market price), Fee, Date (UTC - Coordinated Universal Time)
   * Transaction types: Deposit, Buy, Sell, Withdraw
   * Numbers use dot as decimal separator (English format)
   */
  public static parseBison(rows: Record<string, string>[]): Transaction[] {
    const txs: Transaction[] = [];
    const exchangeName = 'Bison';

    // Helper to find column value case-insensitively
    const findCol = (row: Record<string, string>, partials: string[]): string => {
      const rowKeys = Object.keys(row);
      for (const partial of partials) {
        const match = rowKeys.find(k => k.toLowerCase().trim().includes(partial.toLowerCase()));
        if (match && row[match] != null) return row[match].trim();
      }
      return '';
    };

    if (rows.length > 0) {
      console.log('[Bison Parser] Detected headers:', Object.keys(rows[0]));
    }

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];

      const rawType = findCol(row, ['transaction type']).toUpperCase();

      const asset = findCol(row, ['asset']).toUpperCase();
      const eurAmountStr = findCol(row, ['eur (amount)', 'eur(amount)']);
      const assetAmountStr = findCol(row, ['asset (amount)', 'asset(amount)']);

      const feeStr = findCol(row, ['fee']);
      const rawDate = findCol(row, ['date']);

      if (!rawDate || !rawType) continue;

      // Parse date (yyyy-mm-dd hh:mm:ss UTC)
      let timestamp: string;
      try {
        timestamp = parseSafeDate(rawDate);
      } catch {
        continue;
      }

      // Parse amounts (English dot-decimal format)
      const eurAmount = parseSafeFloat(eurAmountStr, false);
      const assetAmount = parseSafeFloat(assetAmountStr, false);
      const fee = parseSafeFloat(feeStr, false);

      let type: Transaction['type'];
      let txAsset = '';
      let amount = 0;
      let priceEur = 0;
      let feeEur = Math.abs(fee);

      if (rawType === 'BUY') {
        // Buy: EUR → Crypto
        type = 'BUY';
        txAsset = asset;
        amount = Math.abs(assetAmount);
        priceEur = Math.abs(eurAmount);
      } else if (rawType === 'SELL') {
        // Sell: Crypto → EUR
        type = 'SELL';
        txAsset = asset;
        amount = Math.abs(assetAmount);
        priceEur = Math.abs(eurAmount);
      } else if (rawType === 'DEPOSIT') {
        if (asset && assetAmount) {
          // Crypto deposit (e.g. Deposit BTC) = TRANSFER_IN
          type = 'TRANSFER_IN';
          txAsset = asset;
          amount = Math.abs(assetAmount);
          priceEur = 0;
          feeEur = 0;
        } else {
          // EUR deposit → skip (fiat)
          continue;
        }
      } else if (rawType === 'WITHDRAW') {
        if (asset && assetAmount) {
          // Crypto withdrawal = TRANSFER_OUT
          type = 'TRANSFER_OUT';
          txAsset = asset;
          amount = Math.abs(assetAmount);
          priceEur = 0;
          feeEur = 0;
        } else {
          // EUR withdrawal → skip (fiat)
          continue;
        }
      } else {
        // Unknown type: try to classify
        type = CSVParser.determineTransactionType(rawType, 'BUY');
        txAsset = asset;
        amount = Math.abs(assetAmount || eurAmount);
        priceEur = Math.abs(eurAmount);
      }

      // Skip if no crypto asset or zero amount
      const FIAT = ['EUR', 'USD', 'GBP', 'CHF'];
      if (FIAT.includes(txAsset) || !txAsset || amount === 0) continue;

      txs.push({
        id: generateDeterministicId(exchangeName, timestamp, type, txAsset, amount, isNaN(priceEur) ? 0 : priceEur, isNaN(feeEur) ? 0 : feeEur, i),
        timestamp,
        type,
        asset: normalizeAssetName(txAsset),
        amount,
        priceEur: isNaN(priceEur) ? 0 : priceEur,
        feeEur: isNaN(feeEur) ? 0 : feeEur,
        exchange: exchangeName,
      });
    }

    console.log(`[Bison Parser] ${rows.length} rows → ${txs.length} transactions`);
    return txs;
  }


  /**
   * Binance Parser All Statements
   */
  public static parseBinanceAllStatements(rows: Record<string, string>[]): Transaction[] {
    const txs: Transaction[] = [];
    const exchangeName = 'Binance';
    const FIAT_LIKE = ['EUR', 'USD', 'GBP', 'CHF', 'USDT', 'USDC', 'BUSD', 'DAI', 'EURC'];

    const events = rows.map((row, index) => {
      const timeStr = row['Time'] || row['time'] || row['Date'] || row['date'];
      const operation = (row['Operation'] || row['operation'] || '').toLowerCase();
      const coin = (row['Coin'] || row['coin'] || '').toUpperCase();
      const change = parseSafeFloat(row['Change'] || row['change'], false);
      
      let isoTime = timeStr;
      if (timeStr && timeStr.match(/^\d{2}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)) {
        const [datePart, timePart] = timeStr.split(' ');
        const [yy, mm, dd] = datePart.split('-');
        isoTime = `20${yy}-${mm}-${dd}T${timePart}Z`;
      }
      
      let timestamp = 0;
      try {
        timestamp = new Date(parseSafeDate(isoTime)).getTime();
      } catch (e) {}

      return { timestamp, timeStr: parseSafeDate(isoTime), operation, coin, change, index, row };
    }).filter(e => e.timestamp > 0 && e.coin && e.change !== 0);

    events.sort((a, b) => a.timestamp - b.timestamp);
    const tradeEvents: typeof events = [];

    for (const e of events) {
      if (e.operation.includes('deposit')) {
        txs.push({
          id: generateDeterministicId(exchangeName, e.timeStr, 'TRANSFER_IN', e.coin, Math.abs(e.change), 0, 0, e.index),
          timestamp: e.timeStr, type: 'TRANSFER_IN', asset: normalizeAssetName(e.coin), amount: Math.abs(e.change), priceEur: 0, feeEur: 0, exchange: exchangeName
        });
      } else if (e.operation.includes('withdraw')) {
        txs.push({
          id: generateDeterministicId(exchangeName, e.timeStr, 'TRANSFER_OUT', e.coin, Math.abs(e.change), 0, 0, e.index),
          timestamp: e.timeStr, type: 'TRANSFER_OUT', asset: normalizeAssetName(e.coin), amount: Math.abs(e.change), priceEur: 0, feeEur: 0, exchange: exchangeName
        });
      } else if (e.operation.includes('buy crypto with fiat') || e.operation.includes('buy fiat')) {
        txs.push({
          id: generateDeterministicId(exchangeName, e.timeStr, 'BUY', e.coin, Math.abs(e.change), Math.abs(e.change), 0, e.index),
          timestamp: e.timeStr, type: 'BUY', asset: normalizeAssetName(e.coin), amount: Math.abs(e.change), priceEur: Math.abs(e.change), feeEur: 0, exchange: exchangeName
        });
      } else {
        tradeEvents.push(e);
      }
    }

    if (tradeEvents.length > 0) {
      let currentSession: typeof tradeEvents = [tradeEvents[0]];
      
      const processSession = (session: typeof tradeEvents) => {
        const balances: Record<string, number> = {};
        for (const e of session) {
          balances[e.coin] = (balances[e.coin] || 0) + e.change;
        }

        const spent: { coin: string; amount: number }[] = [];
        const received: { coin: string; amount: number }[] = [];
        for (const [coin, netChange] of Object.entries(balances)) {
          if (netChange < -1e-8) spent.push({ coin, amount: Math.abs(netChange) });
          else if (netChange > 1e-8) received.push({ coin, amount: netChange });
        }

        const timestamp = session[0].timeStr;
        const index = session[0].index;

        const TRUE_FIAT = ['EUR', 'USD', 'GBP', 'CHF'];
        const STABLE = ['USDT', 'USDC', 'BUSD', 'DAI', 'EURC', 'FDUSD'];

        if (spent.length === 1 && received.length === 1) {
          const s = spent[0];
          const r = received[0];
          
          const sFiat = TRUE_FIAT.includes(s.coin);
          const rFiat = TRUE_FIAT.includes(r.coin);
          const sStable = STABLE.includes(s.coin);
          const rStable = STABLE.includes(r.coin);

          let tradeValueEur = 0;
          if (sFiat || sStable) tradeValueEur = s.amount;
          else if (rFiat || rStable) tradeValueEur = r.amount;

          if (sFiat) {
            txs.push({
              id: generateDeterministicId(exchangeName, timestamp, 'BUY', r.coin, r.amount, tradeValueEur, 0, index),
              timestamp, type: 'BUY', asset: normalizeAssetName(r.coin), amount: r.amount, priceEur: tradeValueEur, feeEur: 0, exchange: exchangeName
            });
          } else if (rFiat) {
            txs.push({
              id: generateDeterministicId(exchangeName, timestamp, 'SELL', s.coin, s.amount, tradeValueEur, 0, index),
              timestamp, type: 'SELL', asset: normalizeAssetName(s.coin), amount: s.amount, priceEur: tradeValueEur, feeEur: 0, exchange: exchangeName
            });
          } else {
            txs.push({
              id: generateDeterministicId(exchangeName, timestamp, 'SELL', s.coin, s.amount, tradeValueEur, 0, index),
              timestamp, type: 'SELL', asset: normalizeAssetName(s.coin), amount: s.amount, priceEur: tradeValueEur, feeEur: 0, exchange: exchangeName, notes: `Swap → ${r.coin}`
            });
            txs.push({
              id: generateDeterministicId(exchangeName, timestamp, 'BUY', r.coin, r.amount, tradeValueEur, 0, index + 5000),
              timestamp, type: 'BUY', asset: normalizeAssetName(r.coin), amount: r.amount, priceEur: tradeValueEur, feeEur: 0, exchange: exchangeName, notes: `Swap ← ${s.coin}`
            });
          }
        } else {
          let sCount = 0;
          for (const s of spent) {
            if (!FIAT_LIKE.includes(s.coin)) {
              txs.push({
                id: generateDeterministicId(exchangeName, timestamp, 'SELL', s.coin, s.amount, 0, 0, index + 6000 + sCount++),
                timestamp, type: 'SELL', asset: normalizeAssetName(s.coin), amount: s.amount, priceEur: 0, feeEur: 0, exchange: exchangeName, notes: 'Complex Trade Split'
              });
            }
          }
          let rCount = 0;
          for (const r of received) {
            if (!FIAT_LIKE.includes(r.coin)) {
              txs.push({
                id: generateDeterministicId(exchangeName, timestamp, 'BUY', r.coin, r.amount, 0, 0, index + 7000 + rCount++),
                timestamp, type: 'BUY', asset: normalizeAssetName(r.coin), amount: r.amount, priceEur: 0, feeEur: 0, exchange: exchangeName, notes: 'Complex Trade Split'
              });
            }
          }
        }
      };

      for (let i = 1; i < tradeEvents.length; i++) {
        const e = tradeEvents[i];
        if (e.timestamp - currentSession[currentSession.length - 1].timestamp <= 10000) {
          currentSession.push(e);
        } else {
          processSession(currentSession);
          currentSession = [e];
        }
      }
      processSession(currentSession);
    }

    console.log(`[Binance Parser] AllStatements: ${rows.length} rows → ${txs.length} transactions`);
    return txs;
  }

  /**
   * Binance Parser
   */
  public static parseBinance(rows: Record<string, string>[]): Transaction[] {
    if (rows.length === 0) return [];
    
    // Check if it's the "All Statements" format
    if (rows[0]['Operation'] !== undefined || rows[0]['operation'] !== undefined || rows[0]['User ID'] !== undefined) {
      return CSVParser.parseBinanceAllStatements(rows);
    }

    const txs: Transaction[] = [];
    const exchangeName = 'Binance';

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const timeStr = row['Time'] || row['time'] || row['Date'] || row['date'];
      const pair = row['Pair'] || row['pair'];
      const side = (row['Side'] || row['side'] || '').toUpperCase();
      const executedStr = row['Executed'] || row['executed'];
      const amountStr = row['Amount'] || row['amount'];
      const feeStr = row['Fee'] || row['fee'];

      if (!timeStr || !pair || !executedStr) continue;

      const executedMatch = executedStr.match(/^([\d.,]+)([a-zA-Z0-9]+)$/);
      if (!executedMatch) continue;
      
      const amountRaw = parseSafeFloat(executedMatch[1], false);
      const asset = executedMatch[2].toUpperCase();

      const totalAmountMatch = (amountStr || '').match(/^([\d.,]+)([a-zA-Z0-9]+)$/);
      let priceEur = 0;
      if (totalAmountMatch) {
         priceEur = parseSafeFloat(totalAmountMatch[1], false);
      }
      
      const feeMatch = (feeStr || '').match(/^([\d.,]+)([a-zA-Z0-9]*)$/);
      let feeEur = 0;
      if (feeMatch) {
         feeEur = parseSafeFloat(feeMatch[1], false);
      }

      let type: Transaction['type'] = 'BUY';
      if (side === 'BUY') type = 'BUY';
      else if (side === 'SELL') type = 'SELL';
      else type = CSVParser.determineTransactionType(side, 'BUY');

      let isoTime = timeStr;
      if (timeStr.match(/^\d{2}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)) {
        const [datePart, timePart] = timeStr.split(' ');
        const [yy, mm, dd] = datePart.split('-');
        isoTime = `20${yy}-${mm}-${dd}T${timePart}Z`;
      }
      
      let timestamp: string;
      try {
        timestamp = parseSafeDate(isoTime);
      } catch {
        continue;
      }

      txs.push({
        id: generateDeterministicId(exchangeName, timestamp, type, asset, amountRaw, isNaN(priceEur) ? 0 : priceEur, isNaN(feeEur) ? 0 : feeEur, i),
        timestamp,
        type,
        asset: normalizeAssetName(asset),
        amount: amountRaw,
        priceEur: isNaN(priceEur) ? 0 : priceEur,
        feeEur: isNaN(feeEur) ? 0 : feeEur,
        exchange: exchangeName,
      });
    }

    console.log(`[Binance Parser] ${rows.length} rows → ${txs.length} transactions`);
    return txs;
  }

  /**
   * Generic / Mapped CSV Parser
   */
  public static parseGenericWithMapping(
    rows: Record<string, string>[],
    mapping: {
      timestampCol: string;
      typeCol: string;
      assetCol: string;
      amountCol: string;
      priceEurCol: string;
      feeEurCol: string;
      exchangeName: string;
      typeMapping: Record<string, Transaction['type']>;
    }
  ): Transaction[] {
    const txs: Transaction[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rawTimestamp = row[mapping.timestampCol];
      const rawType = row[mapping.typeCol] || '';
      const rawAsset = row[mapping.assetCol];
      const rawAmount = row[mapping.amountCol];
      const rawPriceEur = mapping.priceEurCol ? row[mapping.priceEurCol] : '0';
      const rawFeeEur = mapping.feeEurCol ? row[mapping.feeEurCol] : '0';

      if (!rawTimestamp || !rawAsset || !rawAmount) continue;

      const amountRaw = parseFloat(rawAmount.replace(/,/g, ''));
      const amount = Math.abs(isNaN(amountRaw) ? 0 : amountRaw);
      const priceEur = Math.abs(parseFloat((rawPriceEur || '0').replace(/[^0-9.-]+/g, '')));
      const feeEur = Math.abs(parseFloat((rawFeeEur || '0').replace(/[^0-9.-]+/g, '')));

      // Determine type using custom type mapping or simple defaults
      let type: Transaction['type'] = 'BUY';
      const mappedType = mapping.typeMapping[rawType];
      
      if (mappedType) {
        type = mappedType;
      } else {
        type = CSVParser.determineTransactionType(rawType, 'BUY');
      }

      txs.push({
        id: generateDeterministicId(mapping.exchangeName || 'Generic Import', rawTimestamp, type, rawAsset, isNaN(amount) ? 0 : amount, isNaN(priceEur) ? 0 : priceEur, isNaN(feeEur) ? 0 : feeEur, i),
        timestamp: parseSafeDate(rawTimestamp),
        type,
        asset: normalizeAssetName(rawAsset),
        amount: isNaN(amount) ? 0 : amount,
        priceEur: isNaN(priceEur) ? 0 : priceEur,
        feeEur: isNaN(feeEur) ? 0 : feeEur,
        exchange: mapping.exchangeName || 'Generic Import',
      });
    }

    return txs;
  }
}
