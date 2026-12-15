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
# 3. checks the RPC is mainnet, offers to refund upload buffers left by earlier attempts, checks the
#    deployer holds the rent, then shows the exact cost;
# 4. deploys after you type DEPLOY. Upgradeable on purpose: never --final, so the upgrade authority
#    can upgrade the program or close it and get the rent back (docs/mainnet-deploy.md).
#
# The upload goes to a buffer whose key this script keeps (target/deploy/, never committed), and a
# failed attempt is retried with that same buffer: only the missing parts are uploaded again and no
# SOL is left behind. Load-balanced RPCs need this: the CLI dry-runs a write right after creating the
# buffer, and a node a slot or two behind answers "Error processing Instruction 0: invalid account
# data for instruction" because it hasn't seen the buffer yet.
#
# Env (all optional):
#   LANTERN_RPC               the RPC URL, instead of typing it in
#   LANTERN_DEPLOYER_KEYPAIR  default ~/.config/solana/lantern-mainnet-deployer.json
#   LANTERN_PRIORITY          microlamports per compute unit for the uploads (default 50000)
#   LANTERN_USE_TPU=1         send the uploads straight to validators instead of through the RPC (--use-rpc)
#   ALLOW_NON_MAINNET=1       for a local test validator only
set -euo pipefail
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"

PROGRAM_ID=BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY
MAINNET_GENESIS=5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d
ATTEMPTS=4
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
    --exclude keeper/out --exclude keeper/cache --exclude .claude --exclude .vercel "$SRC/" "$BUILD/"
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
FEES=10000000 # 0.01 SOL: ~330 uploads at 5,000 lamports + priority, with room for retries
BALANCE=$(solana balance "$DEPLOYER_ADDRESS" -u "$RPC" --lamports | cut -d' ' -f1)

# This network's upload buffer: kept across attempts, removed once the program is deployed.
BUFFER_KEY=target/deploy/upload-buffer-${GENESIS:0:8}-keypair.json
[ -f "$BUFFER_KEY" ] || solana-keygen new --no-bip39-passphrase --silent -o "$BUFFER_KEY" >/dev/null
BUFFER=$(solana-keygen pubkey "$BUFFER_KEY")
BUFFERS=$(solana program show --buffers --buffer-authority "$DEPLOYER_ADDRESS" -u "$RPC" --output json)
read -r OURS OTHERS OTHERS_LAMPORTS < <(python3 -c '
import json, sys
bufs = json.loads(sys.argv[1]).get("buffers", [])
ours = sum(b["lamports"] for b in bufs if b["address"] == sys.argv[2])
others = [b for b in bufs if b["address"] != sys.argv[2]]
print(ours, ",".join(b["address"] for b in others) or "-", sum(b["lamports"] for b in others))' "$BUFFERS" "$BUFFER")
[ -n "${OURS:-}" ] || die "Couldn’t read the upload buffers from the RPC."
[ "$OURS" -gt 0 ] && echo "Resuming the upload buffer $BUFFER from an earlier attempt ($(sol "$OURS") SOL already in it)."
if [ "$OTHERS" != "-" ]; then
  echo "Upload buffers left by earlier attempts hold $(sol "$OTHERS_LAMPORTS") SOL: ${OTHERS//,/ }"
  read -r -p "Close them and refund that SOL to $DEPLOYER_ADDRESS? [y/N] " REFUND
  if [ "$REFUND" = y ] || [ "$REFUND" = Y ]; then
    for B in ${OTHERS//,/ }; do
      solana program close "$B" --keypair "$DEPLOYER" --authority "$DEPLOYER" --recipient "$DEPLOYER_ADDRESS" -u "$RPC"
    done
    BALANCE=$((BALANCE + OTHERS_LAMPORTS)) # a lagging node may not show the refund yet
  fi
fi

if solana program show "$PROGRAM_ID" -u "$RPC" >/dev/null 2>&1; then
  DUMP=$(mktemp)
  solana program dump "$PROGRAM_ID" "$DUMP" -u "$RPC" >/dev/null
  if python3 -c 'import sys; a, b = open(sys.argv[1], "rb").read(), open(sys.argv[2], "rb").read(); sys.exit(0 if b[:len(a)] == a and not b[len(a):].strip(b"\0") else 1)' "$SO" "$DUMP"; then
    rm -f "$DUMP" "$BUFFER_KEY"
    solana program show "$PROGRAM_ID" -u "$RPC"
    echo "Already deployed with this exact binary: nothing to do. Next: scripts/mainnet-init.ts (docs/mainnet-deploy.md)"
    exit 0
  fi
  rm -f "$DUMP"
  ACTION=upgrade
  NEED=$((PD_RENT + FEES - OURS)) # the upload buffer: its rent comes back when the upgrade lands
  echo "Program already deployed: this is an UPGRADE (the upgrade authority must be $DEPLOYER_ADDRESS)."
else
  ACTION=deploy
  NEED=$((PD_RENT + PROG_RENT + FEES - OURS))
fi
echo "deployer    $DEPLOYER_ADDRESS holds $(sol "$BALANCE") SOL"
echo "rent        program data $(sol "$PD_RENT") SOL + program account $(sol "$PROG_RENT") SOL (locked while deployed; program data recoverable)"
echo "needs       $(sol "$NEED") SOL more, including fees"
[ "$BALANCE" -ge "$NEED" ] || die "Not enough SOL: send at least $(sol $((NEED - BALANCE))) more to $DEPLOYER_ADDRESS"

echo
read -r -p "Type DEPLOY to $ACTION $PROGRAM_ID on this network: " ANSWER
[ "$ANSWER" = DEPLOY ] || die "Cancelled. Nothing was sent."

echo "== 4. $ACTION (upload buffer $BUFFER)"
# Each flag appears once (the CLI rejects repeats); the env overrides above replace the defaults.
SEND=(--use-rpc)
[ "${LANTERN_USE_TPU:-}" = 1 ] && SEND=()
for ATTEMPT in $(seq 1 $ATTEMPTS); do
  if solana program deploy "$SO" --program-id target/deploy/lantern-keypair.json --buffer "$BUFFER_KEY" \
    --keypair "$DEPLOYER" --upgrade-authority "$DEPLOYER" -u "$RPC" \
    --with-compute-unit-price "${LANTERN_PRIORITY:-50000}" "${SEND[@]}" --max-sign-attempts 100; then
    rm -f "$BUFFER_KEY" # the deploy consumed the buffer
    solana program show "$PROGRAM_ID" -u "$RPC"
    echo "Done. Next: node --use-system-ca scripts/mainnet-init.ts … --send (docs/mainnet-deploy.md)"
    exit 0
  fi
  [ "$ATTEMPT" -lt "$ATTEMPTS" ] || break
  echo "Attempt $ATTEMPT of $ATTEMPTS didn't finish (often an RPC node that hasn't caught up yet). Retrying in 20 s with the same buffer…"
  sleep 20
done
cat >&2 <<EOF
✗ The $ACTION didn't finish after $ATTEMPTS attempts. The SOL is safe in the upload buffer $BUFFER,
  which you control. Run this script again to resume where it stopped, or get the SOL back with:
    solana program close $BUFFER --keypair $DEPLOYER --recipient $DEPLOYER_ADDRESS -u '<RPC>'
EOF
exit 1
