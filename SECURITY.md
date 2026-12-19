# Security policy

Lantern runs community-funded Yes/No prediction markets on Solana. Users' USDC sits in program-owned
vaults, so we take reports about the program and the app seriously and want to hear about anything
that could put funds or users at risk.

## Scope

In scope:

- **The Lantern program on Solana mainnet**: `BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY`.
  Source: [`programs/lantern`](programs/lantern) and the shared math in [`crates/lantern-math`](crates/lantern-math).
- **The web app** at <https://lanternmarkets.fun> and its serverless functions ([`api/`](api), [`server/`](server)):
  anything that could make a user sign a transaction other than the one shown, leak data, or show
  wrong balances, prices or payouts.

Out of scope:

- The devnet deployment and its test-USDC faucet ([`programs/faucet`](programs/faucet)), unless the
  same issue affects mainnet.
- Wallets, RPC providers, Solana itself and other third-party services (please report those to them).
- Denial of service, spam, social engineering and attacks that need a compromised device.
- Findings without a security impact (missing best-practice headers, version banners and the like).

## Reporting a vulnerability

Please report privately, not in public issues, Telegram groups or social media:

- **Preferred:** open a private report on GitHub:
  <https://github.com/bigsander/Lantern/security/advisories/new>
- If you can't use GitHub, send a direct message to [@LanternPreps on X](https://x.com/LanternPreps)
  asking for a private channel. Don't include details in that first message.

Helpful to include:

- what is affected (instruction, account, page or endpoint) and the impact;
- steps to reproduce, ideally a proof of concept on devnet or a local validator;
- the commit or program version you tested.

Please don't test against mainnet funds that aren't yours, don't access or move other users' funds,
and give us a reasonable time to fix the issue before you disclose it.

## What happens next

We'll confirm we received your report, keep you updated while we investigate and fix it, and credit
you in the advisory and release notes if you'd like. We won't take action against good-faith research
that follows this policy.

## Verifying the deployed program

- Program: `BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY` (upgradeable; upgrade authority
  `CS63BkfZLqbn9VYiVdQJsLGcEgj1fMxrdc4QJ6qdxWMv`).
- The program embeds a [security.txt](https://github.com/neodyme-labs/solana-security-txt) with these
  contacts; any explorer that supports it (Solscan, Solana Explorer) shows it.
- Verified build: mainnet upgrades are built with `solana-verify build --library-name lantern` from
  this repository. Compare the on-chain hash with a build of the deployed commit:

  ```sh
  solana-verify get-program-hash -u mainnet-beta BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY
  solana-verify build --library-name lantern
  solana-verify get-executable-hash target/deploy/lantern.so
  ```

- Audits: none yet. [docs/PROTOCOL.md](docs/PROTOCOL.md) describes the design, the math and the known
  risks.
