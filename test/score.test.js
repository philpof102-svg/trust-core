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

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
