#!/usr/bin/env bash
# Deploys (or upgrades) the Lantern program on Solana mainnet. Run from Windows PowerShell:
#
#   wsl -d Ubuntu -u mare -- bash -l /mnt/d/calude/lantern/scripts/mainnet-deploy.sh
#
# It asks for your mainnet RPC URL (so the key stays out of your shell history), or takes it as the
# first argument or LANTERN_RPC.
#
# 1. copies the code from this folder into the WSL build copy (~/lantern), never touching its
#    target/ folder, where the program keypair lives;
# 2. builds the mainnet lantern.so and checks it matches the program id;
# 3. checks the RPC is mainnet and the deployer holds the rent, then shows the exact cost;
# 4. deploys after you type DEPLOY. Upgradeable on purpose: never --final, so the upgrade authority
#    can upgrade the program or close it and get the rent back (docs/mainnet-deploy.md).
#
# Env (all optional):
#   LANTERN_RPC               the RPC URL, instead of typing it in
#   LANTERN_DEPLOYER_KEYPAIR  default ~/.config/solana/lantern-mainnet-deployer.json
#   LANTERN_PRIORITY          microlamports per compute unit for the uploads (default 100000)
#   LANTERN_USE_TPU=1         send the uploads straight to validators instead of through the RPC
#   ALLOW_NON_MAINNET=1       for a local test validator only
set -euo pipefail
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"

PROGRAM_ID=BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY
MAINNET_GENESIS=5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d
RPC=${1:-${LANTERN_RPC:-}}
DEPLOYER=${LANTERN_DEPLOYER_KEYPAIR:-$HOME/.config/solana/lantern-mainnet-deployer.json}
SRC=$(cd "$(dirname "$0")/.." && pwd)
BUILD=$HOME/lantern
die() { echo "✗ $*" >&2; exit 1; }
sol() { awk -v l="$1" 'BEGIN { printf "%.9f", l / 1e9 }' | sed -E 's/0+$//; s/\.$//'; }

[ -n "$RPC" ] || read -r -p "Mainnet RPC URL (Helius, QuickNode…): " RPC
[ -n "$RPC" ] || die "No RPC URL given."
[ -f "$DEPLOYER" ] || die "No deployer keypair at $DEPLOYER. Create one with: solana-keygen new -o $DEPLOYER"
DEPLOYER_ADDRESS=$(solana-keygen pubkey "$DEPLOYER")

echo "== 1. Code: $SRC → $BUILD"
if [ "$SRC" != "$BUILD" ]; then
  mkdir -p "$BUILD"
  rsync -rt --exclude node_modules --exclude dist --exclude target --exclude .git --exclude test-ledger \
    --exclude keeper/out --exclude keeper/cache --exclude .claude "$SRC/" "$BUILD/"
fi
cd "$BUILD"

echo "== 2. Build"
SO=target/deploy/lantern.so
mkdir -p target/deploy
rm -f "$SO" # a failed build must never leave an older binary to deploy
if ! cargo build-sbf --arch v3 --manifest-path programs/lantern/Cargo.toml --sbf-out-dir target/deploy > target/mainnet-build.log 2>&1; then
  tail -30 target/mainnet-build.log >&2
  die "The build failed (full log: $BUILD/target/mainnet-build.log)"
fi
grep -E "^warning|Finished" target/mainnet-build.log || true
[ -f "$SO" ] || die "The build produced no $SO"
[ "$(solana-keygen pubkey target/deploy/lantern-keypair.json)" = "$PROGRAM_ID" ] || die "target/deploy/lantern-keypair.json isn't the program id $PROGRAM_ID"
SIZE=$(stat -c %s "$SO")
echo "lantern.so  $SIZE bytes  sha256 $(sha256sum "$SO" | cut -d' ' -f1)"

echo "== 3. Checks"
GENESIS=$(solana genesis-hash -u "$RPC")
if [ "$GENESIS" != "$MAINNET_GENESIS" ]; then
  [ "${ALLOW_NON_MAINNET:-}" = 1 ] || die "This RPC isn't Solana mainnet (genesis $GENESIS)."
  echo "NOT mainnet ($GENESIS): allowed by ALLOW_NON_MAINNET"
fi
rent() { solana rent "$1" -u "$RPC" --lamports | awk '{print $3}'; }
PD_RENT=$(rent $((SIZE + 45)))
PROG_RENT=$(rent 36)
FEES=10000000 # 0.01 SOL: ~330 uploads at 5,000 lamports + priority, with room for re-sends
BALANCE=$(solana balance "$DEPLOYER_ADDRESS" -u "$RPC" --lamports | cut -d' ' -f1)
if solana program show "$PROGRAM_ID" -u "$RPC" >/dev/null 2>&1; then
  ACTION=upgrade
  NEED=$((PD_RENT + FEES)) # the upload buffer: its rent comes back when the upgrade lands
  echo "Program already deployed: this is an UPGRADE (the upgrade authority must be $DEPLOYER_ADDRESS)."
else
  ACTION=deploy
  NEED=$((PD_RENT + PROG_RENT + FEES))
fi
echo "deployer    $DEPLOYER_ADDRESS holds $(sol "$BALANCE") SOL"
echo "rent        program data $(sol "$PD_RENT") SOL + program account $(sol "$PROG_RENT") SOL (locked while deployed; program data recoverable)"
echo "needs       $(sol "$NEED") SOL including fees"
[ "$BALANCE" -ge "$NEED" ] || die "Not enough SOL: send at least $(sol $((NEED - BALANCE))) more to $DEPLOYER_ADDRESS"

echo
read -r -p "Type DEPLOY to $ACTION $PROGRAM_ID on this network: " ANSWER
[ "$ANSWER" = DEPLOY ] || die "Cancelled. Nothing was sent."

echo "== 4. $ACTION (keep the 12-word buffer phrase the CLI prints until this finishes)"
TPU=(--use-rpc)
[ "${LANTERN_USE_TPU:-}" = 1 ] && TPU=()
if ! solana program deploy "$SO" --program-id target/deploy/lantern-keypair.json \
  --keypair "$DEPLOYER" --upgrade-authority "$DEPLOYER" -u "$RPC" "${TPU[@]}" \
  --with-compute-unit-price "${LANTERN_PRIORITY:-100000}" --max-sign-attempts 100; then
  cat >&2 <<EOF
✗ The $ACTION didn't finish. The SOL is in an upload buffer you control. Either run this script again
  to start over, then get the stranded buffer's SOL back with:
    solana program close --buffers -u '<RPC>' --keypair $DEPLOYER
  or resume: solana-keygen recover -o /tmp/lantern-buffer.json (the 12 words printed above), then
  rerun the solana program deploy line with --buffer /tmp/lantern-buffer.json (docs/mainnet-deploy.md).
EOF
  exit 1
fi
solana program show "$PROGRAM_ID" -u "$RPC"
echo "Done. Next: node --use-system-ca scripts/mainnet-init.ts … --send (docs/mainnet-deploy.md)"
