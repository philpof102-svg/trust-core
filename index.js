'use strict';
/**
 * trust-core — MainStreet's trust JUDGMENT, decentralized.
 * ================================================================================================
 * MainStreet does two separable things: it OBSERVES the world (an indexer watching x402/Base/the bazaar
 * fills its tables) and it JUDGES (a pure classifier turns those signals into a verdict). The observation
 * needs a service — you cannot decentralize watching the chain. The JUDGMENT does not: given the same
 * signals, anyone computes the same verdict. This package is that judgment, extracted PURE — no DB, no
 * network, no deps — so any node runs the classifier locally instead of trusting one operator's hosted
 * endpoint. Feed it signals (from your own known-bad screen + whatever you observe or inject); it returns
 * the same shield + decision the hosted MainStreet returns. Observation stays a reproducible service whose
 * data is re-verifiable (settlements are on-chain, known-bad is public).
 *
 * THE ONE INVARIANT (fail-CLOSED, never open): the known-bad DENY signal is safety-critical, so its
 * ABSENCE must read as "screening unavailable → refuse", NOT as "not denylisted → clear". Every other
 * signal is a risk ENHANCER (it can only add caution); its absence honestly means "unverified", which
 * yields green-unverified / PROCEED_LOW_VALUE, never a confident green. A decentralized classifier that
 * fails open is worse than a centralized one — this file exists to make it fail closed.
 */

const lower = (s) => String(s || '').toLowerCase();

// ── suspicious-TLD heuristic (self-contained) ───────────────────────────────────────────────────
const COMMON_TLDS = new Set(['com', 'org', 'net', 'io', 'ai', 'app', 'dev', 'xyz', 'co', 'sh', 'eth', 'me', 'gov', 'edu']);
function tldOf(url) { try { const h = new URL(url).hostname; const p = h.split('.'); return p[p.length - 1] || ''; } catch { const m = String(url).match(/\.([a-z]{2,})(?:[/:?#]|$)/i); return m ? m[1].toLowerCase() : ''; } }
function isSuspiciousTld(url) { const t = tldOf(url); return !!t && !COMMON_TLDS.has(t); }

/**
 * buildShield — the PURE trust shield. Same logic as MainStreet's buildTrustShield, but over INJECTED
 * signals instead of DB rows. Returns { color:'red'|'yellow'|'green', flags[], reasonShort, explainer,
 * denylisted?, denylistUnavailable?, allowlisted? }.
 *
 * signals = {
 *   deny:   { available:boolean, entry:{reason,severity}|null },   // REQUIRED lens; available:false ⇒ fail-closed red
 *   allow:  { entry:{label,reason,source}|null } | null,
 *   settlement: { payerShares:number[], totalVol:number, count:number, firstBlock:number, lastBlock:number, headBlock:number } | null,
 *   sla:    { n:number, oks:number } | null,
 *   bazaar: { resourcePath:string } | null,
 *   sniper: { launchesSniped:number } | null,
 *   negativeReceipts: number | null,
 *   lawgeckoFlag: {key,severity,detail} | null,
 * }
 */
function buildShield(signals = {}) {
  const flags = [];
  const s = signals || {};

  // 0a) DENY — safety-critical, checked FIRST and FAIL-CLOSED. Absent availability ⇒ red (unavailable),
  //     never a fall-through that could go green (MainStreet's own denylist-unavailable → red rule).
  const deny = s.deny || {};
  if (deny.available === false) {
    return { color: 'red', denylistUnavailable: true, reasonShort: 'denylist-unavailable',
      flags: [{ key: 'denylist-unavailable', severity: 'high', detail: 'Known-bad screening unavailable — cannot confirm this address is not known-bad; refusing by default.' }],
      explainer: 'BLOCKED (fail-closed): the known-bad screen could not be consulted, so this address cannot be confirmed safe.' };
  }
  if (deny.entry) {
    return { color: 'red', denylisted: true, reasonShort: 'denylisted',
      flags: [{ key: 'denylisted', severity: deny.entry.severity || 'high', detail: `Denylisted: ${deny.entry.reason}` }],
      explainer: `BLOCKED: ${deny.entry.reason}. Do not pay this address — confirmed unsafe.` };
  }

  // 0b) ALLOW — an OPERATOR entry forces green; an 'auto-allowlist' entry is advisory and falls through.
  const allowEntry = s.allow && s.allow.entry;
  if (allowEntry && allowEntry.source !== 'auto-allowlist') {
    return { color: 'green', allowlisted: true, allowlistLabel: allowEntry.label, reasonShort: 'allowlisted',
      flags: [{ key: 'allowlisted', severity: 'positive', detail: `Allowlisted (${allowEntry.label}): ${allowEntry.reason} · source: ${allowEntry.source}` }],
      explainer: `TRUSTED: ${allowEntry.label}. ${allowEntry.reason}.` };
  }
  let singlePayer = false;
  if (allowEntry) flags.push({ key: 'auto-allowlisted', severity: 'positive', detail: `Auto-allowlisted (${allowEntry.label}) — advisory only, risk checks still apply.` });

  // 1) single-payer / concentrated-payer (from observed settlements). Absent ⇒ skipped (unverified).
  const st = s.settlement;
  if (st && Array.isArray(st.payerShares) && st.payerShares.length) {
    const total = Number(st.totalVol) || 0;
    const top = Math.max(...st.payerShares.map(Number));
    if (st.payerShares.length === 1 && total > 0.5) { flags.push({ key: 'single-payer', severity: 'high', detail: `100% of $${total.toFixed(2)} volume from 1 buyer — sybil signal.` }); singlePayer = true; }
    else if (top > 0.8 && total > 1) flags.push({ key: 'concentrated-payer', severity: 'medium', detail: `${Math.round(top * 100)}% of volume from 1 buyer.` });
  }

  // 2) fresh-operator (block-derived) & 5) dormant & 6) never-paid — all from settlement block bounds.
  const BASE_BLOCKS_PER_DAY = 43200;
  let freshOperator = false;
  if (st && Number(st.headBlock) && Number(st.firstBlock)) {
    const ageDays = (st.headBlock - st.firstBlock) / BASE_BLOCKS_PER_DAY;
    if (ageDays < 7) { flags.push({ key: 'fresh-operator', severity: 'medium', detail: `Operator first seen ~${ageDays.toFixed(1)} days ago.` }); freshOperator = true; }
  }
  if (st && Number(st.headBlock) && Number(st.lastBlock)) {
    const days = (st.headBlock - st.lastBlock) / BASE_BLOCKS_PER_DAY;
    if (days > 30) flags.push({ key: 'dormant', severity: 'low', detail: `No settlements for ~${Math.floor(days)} days.` });
  }
  if (st && Number(st.count) === 0) flags.push({ key: 'never-paid', severity: 'medium', detail: 'No x402 settlement ever received — endpoint exists but never used.' });

  // 3) SLA probes
  const sla = s.sla;
  if (sla && Number(sla.n) > 0 && Number(sla.oks) === 0) flags.push({ key: 'all-probes-failed', severity: 'high', detail: `Every SLA probe (${sla.n}) failed — endpoint dead or hostile.` });
  else if (sla && Number(sla.n) === 0) flags.push({ key: 'no-probes-yet', severity: 'low', detail: 'No SLA probes recorded yet — endpoint unverified.' });

  // 4) resource path: http / suspicious TLD / admin route
  const path = s.bazaar && s.bazaar.resourcePath;
  if (path) {
    if (String(path).startsWith('http://')) flags.push({ key: 'http-not-https', severity: 'high', detail: 'Resource served over plain HTTP — credentials would leak.' });
    if (isSuspiciousTld(path)) flags.push({ key: 'suspicious-tld', severity: 'medium', detail: `Unusual TLD: ${tldOf(path)}` });
    if (/\/(admin|internal|debug|drop)\b/i.test(path)) flags.push({ key: 'admin-path', severity: 'medium', detail: 'Resource path contains admin/internal/debug — unusual for a paid service.' });
  }

  // 7) known sniper · 8) negative feedback · 9) LawGecko conduct (injected verbatim)
  if (s.sniper && Number(s.sniper.launchesSniped) > 0) flags.push({ key: 'known-sniper', severity: s.sniper.launchesSniped >= 5 ? 'high' : 'medium', detail: `Sniped ${s.sniper.launchesSniped} token launches.` });
  if (Number(s.negativeReceipts) > 0) flags.push({ key: 'negative-feedback', severity: 'high', detail: `${s.negativeReceipts} negative on-chain receipt(s) about this agent.` });
  if (s.lawgeckoFlag && s.lawgeckoFlag.severity) flags.push(s.lawgeckoFlag);

  // Aggregate color — identical thresholds to MainStreet.
  const highCount = flags.filter((f) => f.severity === 'high').length;
  const medCount = flags.filter((f) => f.severity === 'medium').length;
  let color = 'green';
  if (highCount >= 1 || medCount >= 3) color = 'red';
  else if (medCount >= 1 || (singlePayer && freshOperator)) color = 'yellow';
  const worst = flags.find((f) => f.severity === 'high') || flags.find((f) => f.severity === 'medium');
  return { color, flags, reasonShort: worst ? worst.key : (flags.length ? 'ok' : 'green-unverified'),
    explainer: worst ? worst.detail : (flags.length ? 'No blocking risks found.' : 'No signals yet — unverified, not proven safe.') };
}

// preflightDecision — VERBATIM from MainStreet's preflight-core.js (already pure). decision ∈
// BLOCK | CAUTION | PROCEED | PROCEED_LOW_VALUE.
function preflightDecision(shield, scoreRow) {
  let decision, reasoning;
  if (shield.denylisted || shield.denylistUnavailable) {
    decision = 'BLOCK';
    reasoning = shield.explainer || `Red shield (${shield.reasonShort}).`;
  } else if (shield.color === 'red') {
    decision = 'BLOCK';
    reasoning = `Red shield (${shield.reasonShort}). Do not pay without human review.`;
  } else if (shield.color === 'yellow' && (!scoreRow || scoreRow.score < 30)) {
    decision = 'CAUTION';
    reasoning = `Yellow shield + low/no score. Start with the smallest possible payment to test the endpoint before committing more.`;
  } else if (shield.color === 'yellow') {
    decision = 'CAUTION';
    reasoning = `Yellow shield (${shield.reasonShort}). Score=${(scoreRow && scoreRow.score) || 'unranked'} suggests OK to proceed but watch for issues.`;
  } else if (scoreRow && scoreRow.score >= 50) {
    decision = 'PROCEED';
    reasoning = `Green shield + score ${scoreRow.score}/100 + ${scoreRow.job_count} prior jobs. Standard trust assumptions apply.`;
  } else if (scoreRow && scoreRow.score >= 30) {
    decision = 'PROCEED';
    reasoning = `Green shield + moderate score ${scoreRow.score}/100. Safe but not yet proven at scale.`;
  } else {
    decision = 'PROCEED_LOW_VALUE';
    reasoning = `Green shield but no/low score. Use only for low-value calls until proof builds up.`;
  }
  return { decision, reasoning };
}

// isAllowed — VERBATIM gate semantics: BLOCK always refused; CAUTION refused below minScore; PROCEED* ok.
function isAllowed(decision, score, minScore = 30) {
  if (decision === 'BLOCK') return false;
  if (decision === 'CAUTION' && (score == null || Number(score) < minScore)) return false;
  return true;
}

/** verdict — the whole judgment in one call: signals → shield → decision. Pure, offline, deterministic. */
function verdict(signals, scoreRow, { minScore = 30 } = {}) {
  const shield = buildShield(signals);
  const d = preflightDecision(shield, scoreRow);
  return { decision: d.decision, reasoning: d.reasoning, allowed: isAllowed(d.decision, scoreRow && scoreRow.score, minScore), shield };
}

module.exports = { buildShield, preflightDecision, isAllowed, verdict, isSuspiciousTld, tldOf };
