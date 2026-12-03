'use strict';

function rankDestinations(groups, options) {
  const maxBoxes = options && options.maxBoxes != null ? options.maxBoxes : 8;
  return (groups || []).filter(g => g && (g.destination || g.dest) && Number(g.boxes) > 0 && Number(g.boxes) <= maxBoxes)
    .slice().sort((a, b) => Number(a.boxes) - Number(b.boxes) || String(a.destination || a.dest).localeCompare(String(b.destination || b.dest)));
}

function queueFingerprint(children, details) {
  return JSON.stringify((children || []).map((id, i) => [id, details && details[i] || null]));
}

function isFreshMatch(snapshot, pallet, fingerprint, now, maxAge) {
  return !!snapshot && snapshot.pallet === pallet && snapshot.fingerprint === fingerprint && now - snapshot.ts <= maxAge;
}

function planPriority(groups, options) {
  const ranked = rankDestinations(groups, options);
  return ranked.sort((a, b) => Number(a.boxes) - Number(b.boxes) ||
    (Number(a.soonest || Infinity) - Number(b.soonest || Infinity)) ||
    String(a.dest || a.destination).localeCompare(String(b.dest || b.destination)));
}

function validatePlan(snapshot, current) {
  if (!snapshot || snapshot.pallet !== current.pallet) return { ok: false, reason: 'pallet-mismatch' };
  if (snapshot.fingerprint !== current.fingerprint) return { ok: false, reason: 'queue-changed' };
  if (current.now - snapshot.ts > current.maxAge) return { ok: false, reason: 'expired' };
  if (current.queueHasUnknown) return { ok: false, reason: 'unknown-destination' };
  return { ok: true };
}

module.exports = { rankDestinations, queueFingerprint, isFreshMatch, planPriority, validatePlan };
