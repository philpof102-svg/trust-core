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

## The drift-kill — EXECUTED 2026-07-21

A 3-scout map workflow first enumerated the **full** delta list (22, superseding the 4 above — flag
push ORDER, five detail strings, sniper row-presence semantics, the auto-allow green badge re-attach,
`deny.errorMessage` interpolation, adapter contracts D16–D20…). Then, in order:

1. **trust-core adopted the hosted presentation verbatim** (commit `882f681`): hosted
   `tldOf`/`isSuspiciousTld` wholesale, joined `reasonShort`, color-generic explainers, hosted flag
   push order, all detail strings, sniper `lastSeen` + row-presence, auto-badge re-attach. Kept (each
   yields caution, never trust; unreachable via the DB adapter): the positive-availability deny gate,
   the `trustedSignals` allowlist gate, the malformed-lens guards, and `green-unverified` for the
   *unobserved*-empty cold start (adapter always supplies observed lenses).
2. **avisradar delegates** (avisradar commit `cbe689f`): `trust-shield.js` = `gatherShieldSignals(addr,
   db)` (same ~9 SQL reads, same per-heuristic try/catch) → vendored `trust-core.buildShield(signals,
   { trustedSignals:true })`. Deny THROW → `{available:false, errorMessage}`; no-row →
   `{available:true, entry:null}`. Vendored copy (not `file:../` — `railway up` uploads only the tree)
   + `scripts/test-trust-core-sync.js` byte-equality tripwire vs this canonical repo.
3. **Proof:** `scripts/test-shield-parity.js` — 53 checks, deep-equal (flag order included) between the
   delegating implementation and the frozen pre-swap copy (`legacy-trust-shield-frozen.js`) across 17
   fixture cases + the poisoned-denylist and fully-broken-DB fail-closed contracts. Existing suite
   green (trust-shield 7 · preflight 13 · denylist 15 · allowlist-containment 7 · conservation 13).
4. **agent-veille duplicate:** resolved differently — that tree is a STALE fork (pre-fix
   allowlist-first gate) that was *Railway-linked to the production service* (as was `C:\Users\VolKov`!).
   All three dangerous links removed (`railway unlink --yes`, verified only the canonical avisradar
   tree remains linked). The fork is dead weight, not a consumer.

The hosted classifier and this repo now run the SAME judgment. Remaining (deliberate): the hosted
`oracle.js` still has its own copy of the score formulas — trust-core's `score.js` is parity-fuzzed
against it (1100/1100), so wiring `oracle.js` to re-export from the vendored copy is safe whenever
touched next. Deploy of the delegation is Phil's `railway up` gesture.
