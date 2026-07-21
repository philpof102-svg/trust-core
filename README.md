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

The known-bad **deny** signal is safety-critical, so its **absence** reads as *"screening unavailable →
refuse"*, never *"not denylisted → clear"*. Every other signal is a risk **enhancer** (it can only add
caution); its absence honestly means *unverified* → `green-unverified` / `PROCEED_LOW_VALUE`, never a
confident green. **A decentralized classifier that fails open is worse than a centralized one** — this
library is built so it fails closed.

## API

- `buildShield(signals)` → `{ color, flags[], reasonShort, explainer, denylisted?, denylistUnavailable?, allowlisted? }`
- `preflightDecision(shield, scoreRow)` → `{ decision, reasoning }` (verbatim from MainStreet's core)
- `isAllowed(decision, score, minScore=30)` → `boolean`
- `verdict(signals, scoreRow, {minScore})` → `{ decision, reasoning, allowed, shield }`

See the `signals` shape in `index.js`. Every field is optional except that `deny.available` **must** be
supplied (fail-closed). Run `npm test` — pure, offline, deterministic.

## Where the signals come from

Bring your own: a local known-bad screen (e.g. an OFAC/scam address set you ingest yourself), on-chain
settlement history you observe, SLA probes, bazaar-listing metadata. Absent a signal, the check is simply
skipped — honestly `unverified`, never a false green.

MIT.
