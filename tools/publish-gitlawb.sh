#!/usr/bin/env bash
# Publish trust-core to gitlawb — the decentralized judgment lives on the decentralized git network.
# ==================================================================================================
# ⚠️ Linux/macOS ONLY (the gl CLI has no Windows build — on Windows: `wsl bash tools/publish-gitlawb.sh`).
# Idempotent: re-running re-registers (safe) and force-updates the mirror. Same flow as toshi's script:
#   1. real linux gl on PATH (a stale Windows npm `gl` shim inherited into WSL silently shadows it)
#   2. reuse the DID identity (~/.gitlawb/identity.pem — BACK IT UP; that key IS the account)
#   3. register with the public node — STOPS LOUDLY on an iCaptcha challenge (human step, never bypassed)
#   4. `gl mirror` the public GitHub history into gitlawb://<did>/trust-core
set -euo pipefail

NODE_URL="${GITLAWB_NODE:-https://node.gitlawb.com}"
export GITLAWB_NODE="$NODE_URL"
GITHUB_URL="${TRUST_CORE_GITHUB_URL:-https://github.com/philpof102-svg/trust-core}"
echo "· gitlawb node: $NODE_URL"
echo "· github src:   $GITHUB_URL"

NPM_BIN="$(npm config get prefix 2>/dev/null)/bin"
export PATH="$NPM_BIN:$PATH"
if ! gl --version >/dev/null 2>&1; then
  echo "· installing @gitlawb/gl via npm…"
  npm i -g @gitlawb/gl
fi
echo "· gl: $(command -v gl) ($(gl --version)) · helper: $(command -v git-remote-gitlawb || echo MISSING)"

if gl identity show >/dev/null 2>&1; then
  echo "· identity exists (reused): $(gl identity show)"
else
  echo "· creating a new DID identity (saved to ~/.gitlawb/identity.pem — BACK THIS FILE UP)"
  gl identity new
fi
MY_DID="$(gl identity show)"

echo "· registering $MY_DID with $NODE_URL …"
if ! reg_out="$(gl register 2>&1)"; then
  echo "$reg_out"
  if echo "$reg_out" | grep -qi "icaptcha\|captcha\|proof required\|403"; then
    echo "⛔ gitlawb registration needs a human iCaptcha proof — run 'gl quickstart' yourself, then re-run this script."
    exit 2
  fi
  echo "· register returned non-zero (often = already registered) — continuing"
fi

echo "· mirroring $GITHUB_URL → gitlawb://$MY_DID/trust-core …"
gl mirror "$GITHUB_URL" --repo trust-core \
  --description "MainStreet's trust judgment, decentralized — pure, fail-closed, zero-dep safe-to-pay classifier (x402/Base). Provably the same judgment the hosted service runs (53-check parity)."

DID_KEY="$(echo "$MY_DID" | cut -d: -f3)"
echo
echo "✅ trust-core mirrored to gitlawb"
echo "   profile: https://gitlawb.com/${DID_KEY:0:8}"
echo "   verify:  gl repo list   (should now show 'trust-core')"
