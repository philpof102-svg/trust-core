# trust-core

**MainStreet's trust JUDGMENT, decentralized.** A pure, dependency-free classifier that turns injected
signals into a *safe-to-pay* verdict — so any node runs the judgment **locally** instead of trusting one
operator's hosted endpoint.

```js
const { verdict } = require('trust-core');

verdict(
  { deny: { available: true, entry: null } },        // your local known-bad screen said: ran, not listed
  { score: 70, job_count: 10 }                        // an (optional) behavioral score you observed
);
// → { decision: 'PROCEED', allowed: true, shield: { color:'green', … } }
```

## The honest scope — what this does and does **not** decentralize

MainStreet does two separable things:

- **JUDGMENT** — a *pure* classifier: given signals, return a verdict (`BLOCK / CAUTION / PROCEED /
  PROCEED_LOW_VALUE`). This is deterministic; the same signals always give the same answer. **That is
  what this package is.** No DB, no network, no dependencies — anyone runs it, no operator required.
- **OBSERVATION** — an indexer that watches x402 / Base / the bazaar to fill the signals. **This stays a
  service** — you cannot decentralize *watching the world*. But its data is **re-verifiable**: settlements
  are on-chain, the known-bad list is public.

So: the classifier is decentralized; observation remains a *reproducible* service whose inputs anyone can
re-check. This package never claims to remove all servers — it removes the need to trust *one operator's
classifier*.

## The one invariant: fail **closed**, never open

The known-bad **deny** signal is safety-critical, so the gate is **positive**: the caller must *prove*
screening ran (`deny.available === true`, a genuine boolean). **Every** other state — the field omitted,
`null`, `{}`, `available: 'false' | 0 | 1 | undefined`, or any non-`true` value — reads as *"screening
unavailable → refuse"*, never *"not denylisted → clear"*. Absence of screening is never absence of risk.
(A negative check like `if (available === false)` would only catch an *explicit* false and let an omitted
lens sail through to green — the exact fail-open this library is built to prevent.)

Every other signal is a risk **enhancer** (it can only add caution); its absence honestly means
*unverified* → `green-unverified` / `PROCEED_LOW_VALUE`, never a confident green. A **present-but-malformed**
lens (a NaN share, a probe count with the passes dropped) is treated as *unverified*, never as a passing
check — you cannot buy a greener verdict by supplying a broken signal. **A decentralized classifier that
fails open is worse than a centralized one** — this library is built so it fails closed.

### Trust boundary — where signals come from matters

`allow` (operator vouch) and `settlement.payerShares` are attacker-fabricable if the signal bag is
relayed from a counterparty. So the operator-allowlist **green short-circuit** only fires when the caller
attests the bag is locally trusted: `verdict(signals, scoreRow, { trustedSignals: true })` (the operator's
own DB, or this node's own observation). Without that flag, an `allow` entry is advisory and falls through
to the risk checks — a forged `source: 'known-infra'` can never paint over a red. (Deny always runs first
and positively, so no `allow` can rescue a denylisted address regardless.)

## API

- `buildShield(signals, {trustedSignals=false})` → `{ color, flags[], reasonShort, explainer, denylisted?, denylistUnavailable?, allowlisted? }`
- `preflightDecision(shield, scoreRow)` → `{ decision, reasoning }` (verbatim from MainStreet's core)
- `isAllowed(decision, score, minScore=30)` → `boolean`
- `verdict(signals, scoreRow, {minScore=30, trustedSignals=false})` → `{ decision, reasoning, allowed, shield }`

### The score layer (`score.js`, re-exported from the package root)

The 0-100 numbers, extracted with **byte-identical formulas** (parity-fuzzed against the hosted oracle,
1100/1100): `computeActivityScore(metrics, {outcomeAdjust=false})` · `computeScoreAgent` ·
`computeScoreDeployer` · `computeScoreBusiness` · `conductScorePenalty` · `computeScore` (dispatcher).
The one hosted impurity — an env read inside `computeActivityScore` — is the `outcomeAdjust` option, so
scoring is fully deterministic. Scores are **advisory by design**: they can raise trust; the fail-closed
shield always gates first.

See the `signals` shape in `index.js`. Every field is optional except that `deny` **must** carry a genuine
`available: true` (with `entry: {reason,severity} | null`) or the verdict fails closed to BLOCK. Pass
`trustedSignals: true` only when the signal bag is locally trusted (see the trust boundary above). Run
`npm test` — pure, offline, deterministic; the suite includes the adversarial fail-closed cases.

## Where the signals come from

Bring your own: a local known-bad screen (e.g. an OFAC/scam address set you ingest yourself), on-chain
settlement history you observe, SLA probes, bazaar-listing metadata. Absent a signal, the check is simply
skipped — honestly `unverified`, never a false green.

MIT.
