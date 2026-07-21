'use strict';
// trust-core — the decentralized MainStreet judgment. Pure, offline. Run: node test/trust-core.test.js
const assert = require('node:assert');
const { buildShield, preflightDecision, isAllowed, verdict } = require('..');

let pass = 0, fail = 0;
const t = (n, fn) => { try { fn(); pass++; console.log('  ✓ ' + n); } catch (e) { fail++; console.log('  ✗ ' + n + '\n      ' + (e && e.message)); } };
const OK_DENY = { available: true, entry: null };   // screen ran, address not known-bad

console.log('trust-core — MainStreet judgment, pure + fail-closed:');

t('THE INVARIANT: an UNAVAILABLE deny screen → red/BLOCK (fail-closed, never a fall-through to green)', () => {
  const shield = buildShield({ deny: { available: false } });
  assert.equal(shield.color, 'red');
  assert.equal(shield.denylistUnavailable, true);
  assert.equal(preflightDecision(shield, { score: 99 }).decision, 'BLOCK', 'even a high score cannot clear an unavailable screen');
});

t('a denylisted address → red/BLOCK, overriding any score', () => {
  const shield = buildShield({ deny: { available: true, entry: { reason: 'OFAC SDN', severity: 'high' } } });
  assert.equal(shield.color, 'red');
  assert.equal(shield.denylisted, true);
  assert.equal(preflightDecision(shield, { score: 100, job_count: 50 }).decision, 'BLOCK');
});

t('an OPERATOR allowlist entry forces green ONLY with trustedSignals; an auto entry falls through', () => {
  // operator vouch requires the caller to attest the signal bag is locally trusted
  assert.equal(buildShield({ deny: OK_DENY, allow: { entry: { label: 'infra', reason: 'system', source: 'known-infra' } } }, { trustedSignals: true }).color, 'green');
  // auto-allowlisted + a single-payer sybil signal → still not a clean green (falls through)
  const s = buildShield({ deny: OK_DENY, allow: { entry: { label: 'x', reason: 'y', source: 'auto-allowlist' } },
    settlement: { payerShares: [1], totalVol: 5, count: 3 } });
  assert.ok(s.flags.some((f) => f.key === 'single-payer'), 'the risk check still ran despite auto-allowlist');
});

t('a clean address with NO signals → green-unverified → PROCEED_LOW_VALUE (honest cold start, not a false safe)', () => {
  const shield = buildShield({ deny: OK_DENY });
  assert.equal(shield.color, 'green');
  assert.equal(shield.reasonShort, 'green-unverified');
  assert.equal(preflightDecision(shield, null).decision, 'PROCEED_LOW_VALUE');
});

t('color aggregation matches MainStreet: 1 high → red; 3 medium → red; 1 medium → yellow', () => {
  assert.equal(buildShield({ deny: OK_DENY, sla: { n: 4, oks: 0 } }).color, 'red');                 // all-probes-failed (1 high)
  // 3 medium (suspicious-tld + admin-path + concentrated-payer) → red
  assert.equal(buildShield({ deny: OK_DENY, bazaar: { resourcePath: 'https://x.zzz/admin' }, settlement: { payerShares: [0.9, 0.1], totalVol: 5, count: 3 } }).color, 'red');
  // 2 medium (suspicious-tld + admin-path) → yellow (not yet red)
  assert.equal(buildShield({ deny: OK_DENY, bazaar: { resourcePath: 'https://x.zzz/admin' } }).color, 'yellow');
  // 1 medium (suspicious-tld only) → yellow
  assert.equal(buildShield({ deny: OK_DENY, bazaar: { resourcePath: 'https://x.zzz/' } }).color, 'yellow');
});

t('single-payer AND fresh-operator together → yellow (the combined sybil heuristic)', () => {
  const s = buildShield({ deny: OK_DENY, settlement: { payerShares: [1], totalVol: 5, count: 3, firstBlock: 1000, headBlock: 2000, lastBlock: 2000 } });
  const s2 = buildShield({ deny: OK_DENY, settlement: { payerShares: [0.9, 0.1], totalVol: 5, count: 3, firstBlock: 1000, headBlock: 2000, lastBlock: 2000 } });
  assert.equal(s.color, 'red');                       // single-payer high
  assert.equal(s2.color, 'yellow');                   // concentrated (med) + fresh (med) = 2 med → yellow
});

t('DETERMINISM: the same signals always yield the same shield + decision (portable across nodes)', () => {
  const sig = { deny: OK_DENY, sla: { n: 2, oks: 2 }, settlement: { payerShares: [0.5, 0.5], totalVol: 10, count: 4, firstBlock: 1, headBlock: 500000, lastBlock: 499000 } };
  assert.deepEqual(buildShield(sig), buildShield(sig));
  assert.deepEqual(verdict(sig, { score: 60, job_count: 8 }), verdict(sig, { score: 60, job_count: 8 }));
});

t('verdict() composes signals → shield → decision → allowed, in one pure call', () => {
  const v = verdict({ deny: { available: true, entry: { reason: 'drainer', severity: 'high' } } }, { score: 99 });
  assert.equal(v.decision, 'BLOCK');
  assert.equal(v.allowed, false);
  const clean = verdict({ deny: OK_DENY }, { score: 70, job_count: 10 });
  assert.equal(clean.decision, 'PROCEED');
  assert.equal(clean.allowed, true);
});

t('isAllowed gate: BLOCK always refused; CAUTION refused below minScore; PROCEED* allowed', () => {
  assert.equal(isAllowed('BLOCK', 100), false);
  assert.equal(isAllowed('CAUTION', 10, 30), false);
  assert.equal(isAllowed('CAUTION', 40, 30), true);
  assert.equal(isAllowed('PROCEED_LOW_VALUE', 0), true);
});

// ── ADVERSARIAL: the fail-open the design workflow caught. Every one of these MUST refuse. ────────────
console.log('\n  adversarial — the deny gate must fail CLOSED on omission/malformation, not just explicit false:');

t('ATTACK: an OMITTED deny lens (verdict({}, {score:99})) → BLOCK, never PROCEED', () => {
  const v = verdict({}, { score: 99 });
  assert.equal(v.shield.denylistUnavailable, true, 'no deny lens ⇒ screening unavailable');
  assert.equal(v.decision, 'BLOCK');
  assert.equal(v.allowed, false, 'a high score must NOT clear a missing deny lens');
});

t('ATTACK: every non-true deny.available (null/{}/"false"/0/undefined) fails CLOSED to BLOCK', () => {
  const badDeny = [undefined, null, {}, { available: 'false' }, { available: 0 }, { available: undefined }, { entry: { reason: 'x' } /* no available */ }];
  for (const d of badDeny) {
    const v = verdict(d === undefined ? {} : { deny: d }, { score: 99 });
    assert.equal(v.allowed, false, 'deny=' + JSON.stringify(d) + ' must be refused');
    assert.equal(v.decision, 'BLOCK', 'deny=' + JSON.stringify(d) + ' must BLOCK');
  }
});

t('ATTACK: only a genuine boolean available:true clears the gate (proof-of-screening, not truthiness)', () => {
  assert.equal(buildShield({ deny: { available: true, entry: null } }).color, 'green');   // the one accepted state
  assert.equal(buildShield({ deny: { available: 1, entry: null } }).color, 'red');         // truthy but not boolean ⇒ refuse
});

t('ATTACK: a forged operator-allowlist in an UNTRUSTED bag cannot force green (rescues nothing risky)', () => {
  // no trustedSignals attestation → the operator short-circuit is disabled; the risk check still runs
  const forged = { deny: OK_DENY, allow: { entry: { label: 'infra', reason: 'trust me', source: 'known-infra' } },
    sla: { n: 4, oks: 0 } };   // all-probes-failed = high
  const s = buildShield(forged);                        // default trustedSignals:false
  assert.notEqual(s.color, 'green', 'a forged operator vouch must not paint over a red risk');
  assert.equal(s.color, 'red');
  assert.ok(s.flags.some((f) => f.key === 'allowlist-advisory'), 'the untrusted vouch is downgraded to advisory');
  // and it still cannot rescue a denylisted address even WITH trust
  assert.equal(buildShield({ deny: { available: true, entry: { reason: 'OFAC' } }, allow: { entry: { source: 'known-infra' } } }, { trustedSignals: true }).color, 'red');
});

t('ATTACK: NaN-escape — a present SLA lens with n>0 but oks dropped REFUSES (high ⇒ red/BLOCK)', () => {
  const s = buildShield({ deny: OK_DENY, sla: { n: 5 } });   // oks omitted ⇒ was silently skipped before
  assert.equal(s.color, 'red', 'corruption must never grade below the HIGH check it masks (all-probes-failed)');
  assert.ok(s.flags.some((f) => f.key === 'sla-malformed' && f.severity === 'high'), 'malformed SLA lens = high, not medium');
  assert.equal(preflightDecision(s, { score: 99 }).decision, 'BLOCK');
});

t('ATTACK: NaN-escape — a malformed payer-share lens REFUSES (high ⇒ red/BLOCK, ≥ the single-payer it hides)', () => {
  // the proven fail-open: Infinity volume made shares NaN; legacy fired single-payer (high/BLOCK) while
  // a medium malformed flag only gave CAUTION — allowed at score>=30. Corruption now grades HIGH.
  const s = buildShield({ deny: OK_DENY, settlement: { payerShares: [Infinity / Infinity], totalVol: Infinity, count: 3 } });
  assert.equal(s.color, 'red', 'a payment the legacy classifier refused must never become allowed');
  assert.ok(s.flags.some((f) => f.key === 'settlement-malformed' && f.severity === 'high'));
  assert.equal(preflightDecision(s, { score: 55, job_count: 9 }).decision, 'BLOCK');
  assert.equal(isAllowed('BLOCK', 55), false);
});

// ── PRESENTATION PARITY with the hosted classifier (PARITY.md D1-D22) ────────────────────────────────
console.log('\n  presentation parity — hosted formats verbatim (so the hosted service can delegate here):');

t('PARITY reasonShort: joined "sev:key, sev:key" over ALL flags; "no flags" when observed-empty', () => {
  const s = buildShield({ deny: OK_DENY, sla: { n: 0, oks: 0 }, settlement: { payerShares: [], totalVol: 0, count: 0 } });
  // observed zeros: no-probes-yet (low) fires in SLA order BEFORE never-paid (medium) — hosted push order
  assert.equal(s.reasonShort, 'low:no-probes-yet, medium:never-paid');
  const clean = buildShield({ deny: OK_DENY, sla: { n: 2, oks: 2 }, settlement: { payerShares: [0.5, 0.5], totalVol: 10, count: 4 } });
  assert.equal(clean.reasonShort, 'no flags');
  assert.equal(clean.explainer, 'No risk signals detected. Standard x402 trust assumptions apply.');
});

t('PARITY explainer: color-generic strings (red/yellow) exactly as hosted', () => {
  assert.equal(buildShield({ deny: OK_DENY, sla: { n: 4, oks: 0 } }).explainer, 'Multiple risk signals — DO NOT pay this agent without HITL review.');
  assert.equal(buildShield({ deny: OK_DENY, bazaar: { resourcePath: 'https://x.zzz/' } }).explainer, 'Some risk signals — proceed with caution or low-value test call first.');
});

t('PARITY flag order: payer → fresh → SLA → bazaar → dormant → never-paid → sniper (hosted push order)', () => {
  const s = buildShield({ deny: OK_DENY,
    settlement: { payerShares: [0.5, 0.5], totalVol: 10, count: 0, firstBlock: 1000, headBlock: 100000, lastBlock: 1000 },
    sla: { n: 0, oks: 0 }, bazaar: { resourcePath: 'http://x.zzz/admin' }, sniper: { launchesSniped: 2, lastSeen: '2026-01-01' } });
  assert.deepEqual(s.flags.map((f) => f.key),
    ['fresh-operator', 'no-probes-yet', 'http-not-https', 'suspicious-tld', 'admin-path', 'never-paid', 'known-sniper']);
});

t('PARITY sniper: row-presence semantics + full hosted detail (fires even at 0 sniped)', () => {
  const s = buildShield({ deny: OK_DENY, sniper: { launchesSniped: 0, lastSeen: '2026-06-01' } });
  const f = s.flags.find((x) => x.key === 'known-sniper');
  assert.ok(f, 'a sniper ROW flags even at 0 — presence is the signal, as hosted');
  assert.equal(f.severity, 'medium');
  assert.equal(f.detail, 'Sniped 0 token launches within first 10 blocks. Last seen 2026-06-01.');
  assert.equal(buildShield({ deny: OK_DENY, sniper: { launchesSniped: 7, lastSeen: 'x' } }).flags[0].severity, 'high');
});

t('PARITY auto-allow badge: an auto entry SURVIVING to green re-attaches {allowlisted, allowlistLabel}', () => {
  const green = buildShield({ deny: OK_DENY, allow: { entry: { label: 'vet', reason: 'earned', source: 'auto-allowlist' } } });
  assert.equal(green.allowlisted, true);
  assert.equal(green.allowlistLabel, 'vet');
  assert.equal(green.flags[0].detail, 'Auto-allowlisted (vet): earned — advisory only, risk checks still apply.');
  const red = buildShield({ deny: OK_DENY, allow: { entry: { label: 'vet', reason: 'earned', source: 'auto-allowlist' } }, sla: { n: 3, oks: 0 } });
  assert.equal(red.allowlisted, undefined, 'a sybil-flagged auto entry must not carry the trusted badge');
});

t('PARITY deny-unavailable with errorMessage: hosted fail-closed strings verbatim; asOf only when supplied', () => {
  const s = buildShield({ deny: { available: false, errorMessage: 'boom' } });
  assert.equal(s.flags[0].detail, 'Denylist check failed (boom) — cannot confirm this address is not known-bad.');
  assert.equal(s.explainer, 'BLOCKED (fail-closed): the known-bad denylist could not be checked, so this address cannot be confirmed safe — refusing by default.');
  assert.ok(!('asOf' in s), 'no asOf supplied ⇒ field absent (hosted has no asOf)');
  assert.equal(buildShield({ deny: { available: false, asOf: '2026-07-21' } }).asOf, '2026-07-21');
});

t('PARITY tld heuristic is the hosted one: last-two labels + SAFE_SUFFIXES; unparseable = suspicious', () => {
  const { isSuspiciousTld: sus, tldOf: t2 } = require('..');
  assert.equal(t2('https://api.example.tk/x'), '.example.tk');
  assert.equal(sus('https://api.example.tk/x'), true);
  assert.equal(sus('https://foo.example.com/x'), false);          // SAFE_SUFFIX .com
  assert.equal(sus('https://my.app.up.railway.app/x'), false);    // KNOWN_GOOD platform
  assert.equal(sus('/api/search'), true, 'unparseable URL is suspicious, never silently clean');
  assert.equal(sus('https://thing.so/x'), false, '.so is safe in the hosted list');
});

t('GUARD never-paid: fires only on a REAL observed zero — count null/undefined never asserts it', () => {
  const real = buildShield({ deny: OK_DENY, settlement: { payerShares: [], totalVol: 0, count: 0 } });
  assert.ok(real.flags.some((f) => f.key === 'never-paid'));
  const unobserved = buildShield({ deny: OK_DENY, settlement: { payerShares: [], totalVol: 0, count: null } });
  assert.ok(!unobserved.flags.some((f) => f.key === 'never-paid'), 'count:null is "not observed", not "zero"');
});

t('REGRESSION: dropping the aggregate lenses (BIII cold start) still honestly degrades, not blocks', () => {
  // the intended honest-degrade: valid local screen (available:true, not listed) + no aggregates observed
  // ⇒ green-UNVERIFIED ⇒ PROCEED_LOW_VALUE (low-value only), NOT a block and NOT a confident PROCEED.
  const v = verdict({ deny: OK_DENY }, null);
  assert.equal(v.shield.color, 'green');
  assert.equal(v.shield.reasonShort, 'green-unverified');
  assert.equal(v.decision, 'PROCEED_LOW_VALUE');
  assert.equal(v.allowed, true);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
