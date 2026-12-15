# Deploying Lantern to Solana mainnet

**Until you run these steps, the live site stays on devnet on its own.** With no `VITE_NETWORK`
set, a build targets mainnet only once `deployments/mainnet.json` holds a deployment (step 2 writes
it), and devnet until then. So pushing to GitHub before launch keeps the site working on devnet.

Every step was rehearsed on a local validator (`solana-test-validator` 4.5.0) with this exact binary
and these exact commands:

- the deploy script, including the cancel path;
- an interrupted upload and its cleanup;
- an upgrade;
- the setup script;
- trades through the app's own client, each carrying its priority fee;
- closing the program to recover the rent.

## What it costs

The mainnet build of `programs/lantern` is **329,224 bytes**, down from 539,352. Mainnet rent on
14 Dec 2026, from `solana rent` (2,575 lamports per byte, including 128 bytes of account overhead):

| | Bytes | SOL |
|---|---|---|
| ProgramData account (45-byte header + `lantern.so`) | 329,269 | **0.848197275** (locked; recoverable) |
| Program account | 36 | 0.0004223 (locked) |
| Network fees for the deploy (~330 uploads, 50,000 µlamports/CU priority) | | ~0.0017 |
| Config + treasury USDC account (step 2) | 223 + 165 | ~0.0017 |
| **Total** | | **~0.852** |

The same program built the old way would lock 1.389699175 SOL.

- **Have 0.87 SOL in the deployer.** The upload is held in a temporary buffer account that's funded
  up front with the full program-data amount.
- **Closing the program later** returns the 0.8482 SOL of program data. The 36-byte program account
  stays locked forever.
- **Check the rate:** the deploy script prints the live rent before it asks you to confirm.

## What the mainnet build changes

- **Collateral:** `initialize_config` only accepts Circle's USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).
- **Time windows:** every window must be at least an hour. Devnet's test markets (2-minute markets,
  60-second challenges) can't exist on mainnet.
- **Smaller binary:**
  - No on-chain IDL instructions and no per-instruction log line.
  - No error message text; logs carry the error name, which is what the app reads.
  - A size-optimised release profile; see `Cargo.toml` for the measurements.
- **Faucet:** the faucet is a separate devnet-only program; nothing here deploys it.

The devnet build (`--features devnet`) keeps all of the above off.

## Once, any time before launch

1. **Create the deployer.** In an Ubuntu (WSL) shell:

   ```bash
   solana-keygen new -o ~/.config/solana/lantern-mainnet-deployer.json
   ```

   - **Seed phrase:** write it down offline.
   - **Role:** this key becomes the program's upgrade authority and the Config authority.
   - **Location:** it lives outside the repository. `.gitignore` also refuses `*deployer*.json`, and
     `npm run check:secrets` catches a keypair under any name.

2. **Fund it.** Send 0.87 SOL from your own wallet to the address that command prints.

3. **Add the mainnet RPC on Vercel.** Project → Settings → Environment Variables, for Production:

   | Variable | Value |
   |---|---|
   | `VITE_MAINNET_RPC_URL` | Your mainnet RPC with a key **locked to your domain**. It's compiled into the site's JavaScript. |
   | `LANTERN_MAINNET_RPC` | A mainnet RPC for share cards. Server-side only; can be a second, unrestricted key. |

   Devnet builds ignore both, so they can sit there until launch. If `VITE_NETWORK` is set on
   Vercel, delete it (or set it to `mainnet`) before step 3.

## Launch: three commands (Windows PowerShell)

Commands 1 and 2 each ask for your mainnet RPC URL, so the key stays out of your shell history.
Replace `YOUR_FEE_WALLET` with the address that should receive the protocol's fees.

**1. Deploy the program** (builds it in WSL, shows the exact cost, asks you to type `DEPLOY`):

```powershell
wsl -d Ubuntu -u mare -- bash -l /mnt/d/calude/lantern/scripts/mainnet-deploy.sh
```

**2. Create the Config** (sends one ~0.002 SOL transaction and writes `deployments/mainnet.json`):

```powershell
node --use-system-ca D:\calude\lantern\scripts\mainnet-init.ts --keypair '\\wsl.localhost\Ubuntu\home\mare\.config\solana\lantern-mainnet-deployer.json' --treasury-owner YOUR_FEE_WALLET --send
```

**3. Switch the site to mainnet** (Vercel rebuilds for mainnet from the new addresses):

```powershell
cd D:\calude\lantern; git add deployments/mainnet.json; git commit -m "Lantern on mainnet"; git push
```

Notes on each:

- **Step 1** never uses `--final`, so you stay the upgrade authority: you can upgrade the program, or
  close it and get the 0.848 SOL back.
  - It sizes the program account to the binary exactly. Upgrades to a larger binary grow it
    automatically, charging rent only for the added bytes.
  - It sends the uploads through your RPC (`--use-rpc`) with a priority fee of 50,000 µlamports per
    compute unit (`--with-compute-unit-price 50000`). If uploads stall, raise the fee with
    `wsl -d Ubuntu -u mare -- env LANTERN_PRIORITY=200000 bash -l …` (the rest unchanged). If your
    plan rate-limits `sendTransaction`, use `env LANTERN_USE_TPU=1` the same way to send straight to
    validators.
  - It uploads into a buffer whose key it keeps (`target/deploy/` in WSL, never committed) and tries up
    to 4 times, 20 s apart, resuming that same buffer: only missing parts are uploaded again and no SOL
    is left behind. Load-balanced RPCs need this. Right after creating the buffer, and again after the
    last upload, the CLI dry-runs the next step. A node a slot or two behind then answers "Error
    processing Instruction 0: invalid account data for instruction" (or "Instruction 1: incorrect
    program id") because it hasn't seen the buffer yet. Both were reproduced on a local validator with
    mainnet's feature set.
  - Before deploying it lists upload buffers left by earlier attempts and, if you answer `y`, closes
    them and refunds their SOL to the deployer.
  - If the program is already on chain with this exact binary, it says so and spends nothing.
  - It never changes your Solana CLI config, which is still devnet.
- **Step 2** without `--send` is a dry run.
  - **The treasury owner can never be changed.** A multisig vault (Squads) is a good choice.
  - `--arbitrator <address>` sets who rules on disputed outcomes (default: the deployer; can be
    changed later).
  - `--council <address>` sets the Propose page's "Lantern resolver council" (default: the arbitrator).
- **Step 3:** if the build can't find a mainnet RPC, it stops and the devnet site stays live. Add the
  variables, then redeploy from Vercel. Afterwards, check the live site:

  ```powershell
  npm run check:deploy -- https://lantern-peach-pi.vercel.app
  ```

## If the deploy is interrupted

Nothing is lost: the SOL sits in an upload buffer you control. **Run command 1 again.** It resumes
its own buffer where it stopped, and offers to refund any other buffer your deployer owns (for
example one from a deploy run by hand).

To see or refund buffers by hand, in an Ubuntu shell:

```bash
solana program show --buffers --buffer-authority "$(solana-keygen pubkey ~/.config/solana/lantern-mainnet-deployer.json)" -u 'https://…'
```

```bash
solana program close --buffers --keypair ~/.config/solana/lantern-mainnet-deployer.json --recipient "$(solana-keygen pubkey ~/.config/solana/lantern-mainnet-deployer.json)" -u 'https://…'
```

The first lists them (~0.848 SOL each). The second closes them all, with the SOL back to the
deployer: `--recipient` makes sure the refund doesn't go to the CLI's default (devnet) key.

## Afterwards

- **Upgrades:** rerun command 1. It detects the existing program and upgrades it, for fees plus rent
  for any added bytes.

- **Protect the upgrade authority.** Whoever holds it can replace the program, and with it the rules
  for every vault. Once things are stable, move it to a hardware wallet or a multisig; you can still
  upgrade or close the program from there.

  ```bash
  solana program set-upgrade-authority BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY \
    --new-upgrade-authority <NEW_AUTHORITY> --skip-new-upgrade-authority-signer-check \
    --keypair ~/.config/solana/lantern-mainnet-deployer.json -u 'https://…'
  ```

  The Config authority (fees, bonds, windows for new markets) moves separately, with `update_config`.

- **Recovering the SOL** (0.848 SOL back to `--recipient`):

  ```bash
  solana program close BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY --bypass-warning \
    --keypair ~/.config/solana/lantern-mainnet-deployer.json --recipient <YOUR_WALLET> -u 'https://…'
  ```

  **Closing is permanent.**
  - The address can never hold a program again.
  - Every market stops working.
  - Any USDC still in a market's vault becomes unrecoverable for everyone.

  Only close after every market has settled and paid out.

## Transactions on mainnet

Every app transaction carries a compute-unit limit sized from its dry run (+20%) and a priority fee:

- **The fee:** the 75th percentile of what recent transactions writing the same accounts paid, never
  below 100,000 or above 2,000,000 µlamports per compute unit.
- **Cost:** a typical trade pays about 0.000016 SOL in total, and at most ~0.0003 SOL in a fee spike.
