# Parity with the hosted classifier — verified deltas & the drift-kill plan

`trust-core` was extracted from `avisradar/src/mainstreet/trust-shield.js` (`buildTrustShield(addr, db)`).
The **risk-flag derivation and the color rollup are identical** (same nine heuristics, same thresholds,
same `highCount>=1 || medCount>=3 → red / medCount>=1 || (singlePayer && freshOperator) → yellow`). But a
line-by-line read (2026-07-21) found the two are **not byte-identical on output presentation**. Listing
them so the eventual "hosted classifier delegates to trust-core" refactor is a *provable* parity swap, not
a silent contract change.

## The four verified deltas (trust-core vs. hosted `buildTrustShield`)

| # | Field | Hosted (`trust-shield.js`) | trust-core (`index.js`) | Reconciliation for a clean swap |
|---|---|---|---|---|
| 1 | `reasonShort` | ALL flags joined: `"high:single-payer, medium:fresh-operator"` (or `"no flags"`) | the single worst flag key (or `"green-unverified"`) | pick one canonical format; update the other side + any consumer that parses it |
| 2 | `explainer` | color-generic (`"Multiple risk signals — DO NOT pay…"`) | the worst flag's `detail` | decide which is the contract; trust-core's is more specific, hosted's is stabler |
| 3 | `isSuspiciousTld` | `KNOWN_GOOD_HOSTS` + `SAFE_SUFFIXES`, last **two** labels | `COMMON_TLDS` set, last **one** label | **diverges** on e.g. `foo.sh` (hosted: suspicious; core: clean). Port the hosted algorithm into trust-core so the URL lens matches exactly |
| 4 | denylist fail-safe | `try/catch` → on DB throw returns `denylistUnavailable` red | **positive** gate: `deny.available !== true` → red | trust-core's is *stronger* (also catches omitted/null/malformed). The DB adapter must map query-THROW → `{available:false}` and success-no-row → `{available:true, entry:null}` |

Deltas 1–3 are presentation; delta 4 is a **deliberate hardening** trust-core keeps (see README, the
positive-availability gate). Aligning 1–3 is the prerequisite for a green parity test.

## The drift-kill plan (M-ranked — a careful pass on the LIVE classifier, not a rush)

1. Port the hosted `tldOf`/`isSuspiciousTld` (`KNOWN_GOOD_HOSTS`+`SAFE_SUFFIXES`) into trust-core so the
   URL lens is identical (delta 3), and settle one canonical `reasonShort`/`explainer` (deltas 1–2).
2. Refactor `buildTrustShield(addr, db)` into a thin `gatherShieldSignals(addr, db)` (the ~9 existing SQL
   reads, unchanged) → `trustCore.buildShield(signals, { trustedSignals: true })`. **Critical:** map the
   denylist query-THROW → `{ available:false }` and success-no-row → `{ available:true, entry:null }` so
   the existing fail-closed catch (lines 73–91) is preserved through the pure gate (delta 4).
3. Re-export `buildTrustShield` / `preflightDecision` / `isAllowed` from trust-core so `gated-proxy.js`,
   `agent.js` (~15 call sites), and `token-buyer-trust.js` keep working unchanged.
4. Kill the byte-identical `agent-veille/src/mainstreet/` duplicate — make it import the package.
5. **Parity fixture test:** `buildShield(gatherShieldSignals(addr, db)) === buildTrustShield_old(addr, db)`
   over a seeded in-memory DB across a representative address set — must be green before the swap lands.

Until this pass runs, the hosted classifier keeps its own copy. That is honest: **BIII already runs the
decentralized judgment locally** (it does not call the hosted classifier to judge) — this refactor is
code-hygiene for the *hosted* service so the open and hosted judgments cannot drift, not a change in how
decentralized a consumer is.
