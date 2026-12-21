import '../protocol/devnet/polyfill';
import { Buffer } from 'buffer';
import { PublicKey, SystemProgram, Transaction, TransactionInstruction, type Connection } from '@solana/web3.js';
import { RPC_ENDPOINT } from '../config';
import { connect } from '../protocol/devnet/rpc';
import { getSigner } from '../wallet/signer';
import { fetchPublicAdminConfig, recordGhostDeposit } from './adminClient';

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const MAINNET_USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');

let conn: Connection | null = null;
const connection = () => (conn ??= connect(RPC_ENDPOINT));

function findAta(owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  )[0];
}

function createAtaIdempotentIx(
  payer: PublicKey,
  ata: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
): TransactionInstruction {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

function splTransferIx(
  source: PublicKey,
  dest: PublicKey,
  owner: PublicKey,
  amountUnits: bigint,
): TransactionInstruction {
  const data = Buffer.alloc(9);
  data[0] = 3;
  new DataView(data.buffer, data.byteOffset, data.byteLength).setBigUint64(1, amountUnits, true);
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data,
  });
}

export async function sendGhostDeposit(opts: {
  ghostId: string;
  amount: number;
  asset: 'SOL' | 'USDC';
  side?: 'yes' | 'no' | 'fund';
}): Promise<string> {
  const signer = getSigner();
  if (!signer) throw new Error('Connect your wallet first.');

  const cfg = await fetchPublicAdminConfig();
  const envWallet = (import.meta.env as Record<string, string | undefined>).VITE_GHOST_TREASURY_WALLET ?? '';
  const treasuryAddr = (cfg?.treasuryWallet || envWallet).trim();
  if (!treasuryAddr) {
    throw new Error('Treasury wallet is not configured yet.');
  }

  const dest = new PublicKey(treasuryAddr);
  const c = connection();
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: signer.publicKey, blockhash, lastValidBlockHeight });

  if (opts.asset === 'SOL') {
    const lamports = BigInt(Math.round(opts.amount * 1_000_000_000));
    if (lamports <= 0n) throw new Error('Enter a valid SOL amount.');
    tx.add(SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: dest, lamports }));
  } else {
    const units = BigInt(Math.round(opts.amount * 1_000_000));
    if (units <= 0n) throw new Error('Enter a valid USDC amount.');
    const sourceAta = findAta(signer.publicKey, MAINNET_USDC_MINT);
    const destAta = findAta(dest, MAINNET_USDC_MINT);
    tx.add(createAtaIdempotentIx(signer.publicKey, destAta, dest, MAINNET_USDC_MINT));
    tx.add(splTransferIx(sourceAta, destAta, signer.publicKey, units));
  }

  let signature: string;
  if (signer.signTransaction) {
    const signed = await signer.signTransaction(tx);
    signature = await c.sendRawTransaction(signed.serialize(), { preflightCommitment: 'confirmed', maxRetries: 5 });
  } else if (signer.sendTransaction) {
    signature = await signer.sendTransaction(tx, c);
  } else {
    throw new Error('This wallet cannot sign transactions.');
  }

  const confirmed = await c.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
  if (confirmed.value.err) {
    throw new Error('Transaction failed on-chain.');
  }

  await recordGhostDeposit({
    signature,
    wallet: signer.publicKey.toBase58(),
    ghostId: opts.ghostId,
    amount: opts.amount,
    asset: opts.asset,
    side: opts.side ?? 'fund',
  }).catch(() => {});

  return signature;
}