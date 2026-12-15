import type { Transaction } from './db';

const generateId = () => Math.random().toString(36).substring(2, 15);

export interface ScanResult {
  transactions: Transaction[];
  scannedAddress: string;
  chain: string;
}

export class BlockchainScanner {
  /**
   * Scans a Bitcoin address using Blockstream's free client-side API.
   */
  public static async scanBitcoin(address: string): Promise<Transaction[]> {
    const url = `https://blockstream.info/api/address/${address.trim()}/txs`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Blockstream API returned status: ${response.status}`);
    
    const txsData = await response.json();
    const transactions: Transaction[] = [];

    for (const tx of txsData) {
      const timestamp = tx.status?.block_time 
        ? new Date(tx.status.block_time * 1000).toISOString()
        : new Date().toISOString();

      let inputSum = 0;
      let outputSum = 0;

      // Check if address is in inputs (Outflow)
      for (const vin of tx.vin) {
        if (vin.prevout && vin.prevout.scriptpubkey_address === address) {
          inputSum += vin.prevout.value;
        }
      }

      // Check if address is in outputs (Inflow)
      for (const vout of tx.vout) {
        if (vout.scriptpubkey_address === address) {
          outputSum += vout.value;
        }
      }

      const diff = outputSum - inputSum; // in satoshis
      const amount = Math.abs(diff) / 100000000; // to BTC
      
      if (amount === 0) continue;

      const type: Transaction['type'] = diff > 0 ? 'TRANSFER_IN' : 'TRANSFER_OUT';
      const feeBtc = tx.fee ? tx.fee / 100000000 : 0;

      transactions.push({
        id: generateId(),
        timestamp,
        type,
        asset: 'BTC',
        amount,
        priceEur: 0, // In offline client mode, user can edit this manually or we default to 0
        feeEur: 0,   // BTC fee, converted to EUR if available, otherwise 0
        exchange: 'Bitcoin Ledger',
        notes: `TxID: ${tx.txid}. Gas/TX Fee: ${feeBtc.toFixed(6)} BTC.`,
      });
    }

    return transactions;
  }

  /**
   * Scans an Ethereum address using the free Blockscout API.
   */
  public static async scanEthereum(address: string): Promise<Transaction[]> {
    const cleanAddr = address.trim().toLowerCase();
    const url = `https://eth.blockscout.com/api/v2/addresses/${cleanAddr}/transactions?limit=20`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Blockscout API returned status: ${response.status}`);

    const data = await response.json();
    const items = data.items || [];
    const transactions: Transaction[] = [];

    for (const item of items) {
      const timestamp = item.timestamp ? new Date(item.timestamp).toISOString() : new Date().toISOString();
      const from = (item.from?.hash || '').toLowerCase();
      const valueWei = parseFloat(item.value || '0');
      const amountEth = valueWei / 1e18;

      if (amountEth === 0) continue;

      const type: Transaction['type'] = from === cleanAddr ? 'TRANSFER_OUT' : 'TRANSFER_IN';
      const feeEth = item.fee ? parseFloat(item.fee) / 1e18 : 0;

      transactions.push({
        id: generateId(),
        timestamp,
        type,
        asset: 'ETH',
        amount: amountEth,
        priceEur: 0,
        feeEur: 0,
        exchange: 'Ethereum Ledger',
        notes: `TxID: ${item.hash}. Gas Fee: ${feeEth.toFixed(6)} ETH.`,
      });
    }

    return transactions;
  }

  /**
   * Scans a Solana address using public Solana JSON-RPC endpoints.
   */
  public static async scanSolana(address: string): Promise<Transaction[]> {
    const rpcUrl = 'https://api.mainnet-beta.solana.com';
    const cleanAddr = address.trim();

    // 1. Get transaction signatures
    const sigResponse = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getSignaturesForAddress',
        params: [cleanAddr, { limit: 10 }]
      })
    });

    if (!sigResponse.ok) throw new Error(`Solana RPC signatures failed with status: ${sigResponse.status}`);
    const sigData = await sigResponse.json();
    const signatures = sigData.result || [];

    const transactions: Transaction[] = [];

    // 2. Fetch details for each signature
    for (const sigInfo of signatures) {
      const txResponse = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'getTransaction',
          params: [sigInfo.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]
        })
      });

      if (!txResponse.ok) continue;
      const txDetails = await txResponse.json();
      const tx = txDetails.result;
      if (!tx) continue;

      const timestamp = tx.blockTime 
        ? new Date(tx.blockTime * 1000).toISOString()
        : new Date().toISOString();

      const meta = tx.meta;
      if (!meta) continue;

      // Track lamports balances
      const accountKeys = tx.transaction.message.accountKeys.map((k: any) => k.pubkey || k);
      const addrIndex = accountKeys.indexOf(cleanAddr);

      if (addrIndex === -1) continue;

      const preBalance = meta.preBalances[addrIndex];
      const postBalance = meta.postBalances[addrIndex];
      const balanceChange = postBalance - preBalance; // in lamports
      const amountSol = Math.abs(balanceChange) / 1e9;

      if (amountSol === 0 || Math.abs(balanceChange) < 10000) continue; // Skip very small transfers or gas fee adjustments

      // Determine transaction type based on change direction
      // If we paid fee, include that
      const isOutflow = balanceChange < 0;
      const type: Transaction['type'] = isOutflow ? 'TRANSFER_OUT' : 'TRANSFER_IN';
      const feeSol = meta.fee / 1e9;

      transactions.push({
        id: generateId(),
        timestamp,
        type,
        asset: 'SOL',
        amount: amountSol,
        priceEur: 0,
        feeEur: 0,
        exchange: 'Solana Ledger',
        notes: `Signature: ${sigInfo.signature.substring(0, 10)}... Fee: ${feeSol.toFixed(6)} SOL.`,
      });
    }

    return transactions;
  }

  /**
   * Scans a Sui address using public Sui JSON-RPC endpoints.
   */
  public static async scanSui(address: string): Promise<Transaction[]> {
    const rpcUrl = 'https://fullnode.mainnet.sui.io';
    const cleanAddr = address.trim();

    // 1. Query transaction blocks
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'suix_queryTransactionBlocks',
        params: [
          {
            filter: { ToAddress: cleanAddr }
          },
          null,
          10,
          true
        ]
      })
    });

    if (!response.ok) throw new Error(`Sui RPC query failed: ${response.status}`);
    const data = await response.json();
    const blocks = data.result?.data || [];
    const transactions: Transaction[] = [];

    for (const block of blocks) {
      const timestampMs = parseInt(block.timestampMs || Date.now().toString());
      const timestamp = new Date(timestampMs).toISOString();
      const digest = block.digest;
      const sender = block.transaction?.data?.sender;

      // In client side without loading huge SDKs, we extract standard transfers:
      // Since SUI has rich gas and effects object, let's look at gasPayment outputs or balanceChanges
      const balanceChanges = block.effects?.balanceChanges || [];
      let suiChange = 0;

      for (const change of balanceChanges) {
        if (change.owner?.AddressOwner === cleanAddr && change.coinType === '0x2::sui::SUI') {
          suiChange += parseFloat(change.amount);
        }
      }

      const amountSui = Math.abs(suiChange) / 1e9;
      if (amountSui === 0) continue;

      const type: Transaction['type'] = suiChange > 0 ? 'TRANSFER_IN' : 'TRANSFER_OUT';
      
      transactions.push({
        id: generateId(),
        timestamp,
        type,
        asset: 'SUI',
        amount: amountSui,
        priceEur: 0,
        feeEur: 0,
        exchange: 'Sui Ledger',
        notes: `Digest: ${digest}. Sender: ${sender.substring(0, 10)}...`,
      });
    }

    return transactions;
  }

  /**
   * Orchestrates address scanning across the requested chains.
   */
  public static async scanAddress(chain: 'BTC' | 'ETH' | 'SOL' | 'SUI', address: string): Promise<Transaction[]> {
    if (!address) return [];

    switch (chain) {
      case 'BTC':
        return await this.scanBitcoin(address);
      case 'ETH':
        return await this.scanEthereum(address);
      case 'SOL':
        return await this.scanSolana(address);
      case 'SUI':
        return await this.scanSui(address);
      default:
        throw new Error(`Unsupported chain: ${chain}`);
    }
  }
}
