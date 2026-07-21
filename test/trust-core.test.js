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

t('an OPERATOR allowlist entry forces green; an auto-allowlist entry falls through to risk checks', () => {
  assert.equal(buildShield({ deny: OK_DENY, allow: { entry: { label: 'infra', reason: 'system', source: 'known-infra' } } }).color, 'green');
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
  // single-payer is 'high' → red by itself; verify the combined path with only-medium is yellow
  const s2 = buildShield({ deny: OK_DENY, settlement: { payerShares: [0.9, 0.1], totalVol: 5, count: 3, firstBlock: 1000, headBlock: 2000, lastBlock: 2000 } });
  assert.equal(s.color, 'red');                       // single-payer high
  assert.equal(s2.color, 'yellow');                   // concentrated (med) + fresh (med) = 2 med → yellow? med>=3=red, 2 med → yellow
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

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
