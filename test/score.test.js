'use strict';
// trust-core/score — the SCORE half of the judgment, pure + deterministic. Run: node test/score.test.js
const assert = require('node:assert');
const { computeActivityScore, computeScoreAgent, computeScoreDeployer, computeScoreBusiness,
  conductScorePenalty, computeScore, SUBJECT_TYPES } = require('../score');

let pass = 0, fail = 0;
const t = (n, fn) => { try { fn(); pass++; console.log('  ✓ ' + n); } catch (e) { fail++; console.log('  ✗ ' + n + '\n      ' + (e && e.message)); } };

console.log('trust-core/score — MainStreet scoring, pure + deterministic:');

t('PURITY: the env impurity is gone — outcomeHistory is IGNORED unless outcomeAdjust is passed', () => {
  const m = { jobCount: 100, daysSinceLastJob: 1, outcomeHistory: { graduated: 2, rugged: 1 } };
  const off = computeActivityScore(m);                                  // default: no adjustment
  const on = computeActivityScore(m, { outcomeAdjust: true });          // +6 (2 graduated) - 10 (1 rugged) = -4
  assert.equal(on, off - 4, 'outcomeAdjust applies +3/graduated (cap +6) and -10/rugged (cap -20)');
  // and the caps hold
  const capped = computeActivityScore({ jobCount: 100, daysSinceLastJob: 1, outcomeHistory: { graduated: 99, rugged: 99 } }, { outcomeAdjust: true });
  assert.equal(capped, off + 6 - 20, 'both caps enforced');
});

t('DETERMINISM: same metrics + same options ⇒ same score, always', () => {
  const m = { jobCount: 42, daysSinceLastJob: 3, successRate: 0.9, alive: true, ageDays: 40, snapshotDaysLast30: 22, tagCount: 6, proofs: [{ weight: 8 }, { weight: 8 }] };
  assert.equal(computeActivityScore(m), computeActivityScore(m));
  assert.equal(computeScoreDeployer({ launchCount: 5, survivalRate: 1, cumulativeLiquidityUsd: 1e6, daysSinceLastLaunch: 7, platformDiversity: 3, walletAgeDays: 365 }),
    computeScoreDeployer({ launchCount: 5, survivalRate: 1, cumulativeLiquidityUsd: 1e6, daysSinceLastLaunch: 7, platformDiversity: 3, walletAgeDays: 365 }));
});

t('activity: hand-computed anchor — 1000 jobs, active today, nothing else = 30 activity + 15 recency = 45', () => {
  assert.equal(computeActivityScore({ jobCount: 1000, daysSinceLastJob: 0 }), 45);
});

t('agent: sample-confidence guard — 1 job at 100% success cannot fake a proven agent', () => {
  const one = computeScoreAgent({ successRate: 1, jobCount: 1, usdcVolume: 0, daysSinceLastJob: 0 });
  const ten = computeScoreAgent({ successRate: 1, jobCount: 10, usdcVolume: 0, daysSinceLastJob: 0 });
  assert.ok(one < ten, '1-job success (' + one + ') must score below 10-job success (' + ten + ')');
  assert.equal(ten - one, 45, 'confidence scales the 50-pt success part: 5 vs 50');
});

t('deployer: recency is ATTENUATED by survival — a fresh serial rugger gets no recency boost', () => {
  const rugger = computeScoreDeployer({ launchCount: 23, survivalRate: 0, cumulativeLiquidityUsd: 500, daysSinceLastLaunch: 1, platformDiversity: 1, walletAgeDays: 3 });
  const legit = computeScoreDeployer({ launchCount: 5, survivalRate: 1, cumulativeLiquidityUsd: 1e6, daysSinceLastLaunch: 7, platformDiversity: 3, walletAgeDays: 365 });
  assert.ok(rugger < 20, 'serial rugger stays low (got ' + rugger + ')');
  assert.ok(legit > 85, 'proven dev scores high (got ' + legit + ')');
});

t('deployer: identity-only path — zero launches + proofs = pure proof bonus (capped 40), never 0', () => {
  assert.equal(computeScoreDeployer({ launchCount: 0, proofs: [{ weight: 10 }, { weight: 10 }] }), 20);
  assert.equal(computeScoreDeployer({ launchCount: 0, proofs: Array(20).fill({ weight: 10 }) }), 40);
});

t('conduct penalty tiers: ABUSIVE 25 · RISKY 12 · MIXED 4 · CLEAN/UNKNOWN/none 0 (penalty-only)', () => {
  assert.equal(conductScorePenalty({ conduct: 'ABUSIVE' }), 25);
  assert.equal(conductScorePenalty({ conduct: 'risky' }), 12);
  assert.equal(conductScorePenalty({ conduct: 'MIXED' }), 4);
  assert.equal(conductScorePenalty({ conduct: 'CLEAN' }), 0);
  assert.equal(conductScorePenalty(null), 0);
});

t('clamps: every scorer stays in [0, 100] under hostile inputs', () => {
  for (const m of [{ jobCount: 1e12, successRate: 99, proofs: Array(99).fill({ weight: 1e6 }), alive: true, ageDays: 1e6, snapshotDaysLast30: 99, tagCount: 99, daysSinceLastJob: 0 },
                   { jobCount: -5, successRate: -3, daysSinceLastJob: -1 }]) {
    const s = computeActivityScore(m, { outcomeAdjust: true });
    assert.ok(s >= 0 && s <= 100, 'activity clamp (got ' + s + ')');
  }
  const d = computeScoreDeployer({ launchCount: 99, survivalRate: 99, cumulativeLiquidityUsd: 1e18, daysSinceLastLaunch: 0, platformDiversity: 99, walletAgeDays: 1e9, proofs: Array(99).fill({ weight: 1e6 }) });
  assert.ok(d >= 0 && d <= 100, 'deployer clamp (got ' + d + ')');
});

t('dispatcher routes by subjectType (agent / deployer / default business)', () => {
  assert.equal(computeScore({ subjectType: SUBJECT_TYPES.AGENT_ONCHAIN, successRate: 1, jobCount: 10, usdcVolume: 0, daysSinceLastJob: 0 }),
    computeScoreAgent({ successRate: 1, jobCount: 10, usdcVolume: 0, daysSinceLastJob: 0 }));
  assert.equal(computeScore({ subjectType: SUBJECT_TYPES.DEPLOYER_ONCHAIN, launchCount: 0, proofs: [] }), 0);
  assert.equal(computeScore({ rating: 5, reviewCount: 1000 }), computeScoreBusiness({ rating: 5, reviewCount: 1000 }));
});

// ── 2026-08-12: "no data" was scoring as "paid today", and the fallback was dead code ────────────
// `finite(v, fallback)` arrived with ab33fbc to stop NaN escaping the clamp. It does. But
// `Number(null)` is 0 and `Number.isFinite(0)` is true, so `finite(null, 30)` returns 0, never 30 —
// and the producer sends exactly null: leaderboard-builder's loadSettlements() returns null when an
// address has NO settlements, which buildMetrics propagates as `daysSinceLastJob: null`. So an
// address that was NEVER PAID scored with FULL recency, identical to one paid today: 48 vs 48 on a
// 100-job agent, 13 points above the fallback this file declares. The neutral value became the most
// flattering assertion, which is the fail-OPEN direction.
// The hosted implementation (avisradar oracle.js) never had this — it reads `Number(x ?? 30)`, and
// the vendored header promises byte-identity with it. Parity was fuzzed 1100/1100 at extraction
// (36f1c5b) and never re-run, so the regression rode in behind a comment that still said `?? not ||`.
// Both directions are pinned below: null/undefined take the fallback, NaN still cannot escape, and a
// legitimate 0 still means "active today" (the original `??`-not-`||` fix, which must not be undone).
t('recency: NO DATA (null) takes the declared fallback — it is NOT "active today"', () => {
  const base = { jobCount: 100, successRate: null, alive: true, ageDays: 300, snapshotDaysLast30: 30, tagCount: 3 };
  const jamais = computeActivityScore({ ...base, daysSinceLastJob: null });
  const absent = computeActivityScore({ ...base, daysSinceLastJob: undefined });
  const aujourdhui = computeActivityScore({ ...base, daysSinceLastJob: 0 });
  const repli = computeActivityScore({ ...base, daysSinceLastJob: 30 });
  assert.equal(jamais, absent, 'null must read like undefined — both are "we hold no settlement"');
  assert.equal(jamais, repli, 'null must land on the declared 30-day fallback');
  assert.ok(jamais < aujourdhui, 'never-paid (' + jamais + ') must score BELOW paid-today (' + aujourdhui + ')');
});

t('recency: the same hole in computeScoreAgent — null takes its 365 fallback, not day zero', () => {
  const base = { successRate: 0.9, jobCount: 100, usdcVolume: 0 };
  const jamais = computeScoreAgent({ ...base, daysSinceLastJob: null });
  assert.equal(jamais, computeScoreAgent({ ...base, daysSinceLastJob: undefined }), 'null reads like undefined');
  assert.equal(jamais, computeScoreAgent({ ...base, daysSinceLastJob: 365 }), 'null lands on the declared 365-day fallback');
  assert.ok(jamais < computeScoreAgent({ ...base, daysSinceLastJob: 0 }), 'never-paid scores below paid-today');
  // Third call site, same hole: a deployer that never launched must not read as "launched today".
  const dep = { launchCount: 5, survivalRate: 1, cumulativeLiquidityUsd: 1e6, platformDiversity: 3, walletAgeDays: 365 };
  assert.equal(computeScoreDeployer({ ...dep, daysSinceLastLaunch: null }),
    computeScoreDeployer({ ...dep, daysSinceLastLaunch: 365 }), 'deployer: null takes the 365 fallback');
  assert.ok(computeScoreDeployer({ ...dep, daysSinceLastLaunch: null })
    < computeScoreDeployer({ ...dep, daysSinceLastLaunch: 0 }), 'deployer: never-launched scores below launched-today');
});

t('recency: the NaN hardening SURVIVES, and a legitimate 0 still means active today', () => {
  const base = { jobCount: 100, successRate: null, alive: true, ageDays: 300, snapshotDaysLast30: 30, tagCount: 3 };
  const repli = computeActivityScore({ ...base, daysSinceLastJob: 30 });
  assert.equal(computeActivityScore({ ...base, daysSinceLastJob: NaN }), repli, 'NaN still cannot escape into the clamp');
  assert.equal(computeActivityScore({ ...base, daysSinceLastJob: 'pas un nombre' }), repli, 'a non-numeric string still takes the fallback');
  // The ORIGINAL fix (`??` not `||`): 0 is a legitimate reading, not a missing one.
  assert.ok(computeActivityScore({ ...base, daysSinceLastJob: 0 }) > repli, 'a measured 0 must still beat the fallback');
  assert.ok(computeScoreAgent({ successRate: 0.9, jobCount: 100, usdcVolume: 0, daysSinceLastJob: 0 })
    > computeScoreAgent({ successRate: 0.9, jobCount: 100, usdcVolume: 0, daysSinceLastJob: 365 }), 'same for the agent scorer');
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
