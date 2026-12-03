const assert = require('assert');

// RED: these helpers do not exist yet. The implementation will expose the
// pure planning rules through module.exports when loaded under Node.
const { rankDestinations, queueFingerprint, isFreshMatch, planPriority, validatePlan } = require('./fuse-transship-knife.testable.js');

assert.deepStrictEqual(
  rankDestinations([
    { destination: 'LAX', boxes: 5 },
    { destination: 'SEA', boxes: 2 },
    { destination: 'DAL', boxes: 9 },
  ], { maxBoxes: 8 }).map(x => x.destination),
  ['SEA', 'LAX']
);

assert.notStrictEqual(queueFingerprint(['a', 'b'], [{ destination: 'X' }, { destination: 'Y' }]),
  queueFingerprint(['b', 'a'], [{ destination: 'Y' }, { destination: 'X' }]));

assert.strictEqual(isFreshMatch({ pallet: 'P1', fingerprint: 'abc', ts: 1000 }, 'P1', 'abc', 2000, 5000), true);
assert.strictEqual(isFreshMatch({ pallet: 'P2', fingerprint: 'abc', ts: 1000 }, 'P1', 'abc', 2000, 5000), false);

assert.deepStrictEqual(planPriority([
  { dest: 'LAX', boxes: 3, soonest: 5000 },
  { dest: 'SEA', boxes: 3, soonest: 4000 },
  { dest: 'DAL', boxes: 1, soonest: 9000 },
], { maxBoxes: 8 }).map(x => x.dest), ['DAL', 'SEA', 'LAX']);

assert.deepStrictEqual(validatePlan({ pallet: 'P1', fingerprint: 'abc', ts: 1000 }, {
  pallet: 'P1', fingerprint: 'abc', now: 2000, maxAge: 5000, queueHasUnknown: false,
}), { ok: true });
assert.strictEqual(validatePlan({ pallet: 'P1', fingerprint: 'old', ts: 1000 }, {
  pallet: 'P1', fingerprint: 'abc', now: 2000, maxAge: 5000, queueHasUnknown: false,
}).ok, false);
assert.strictEqual(validatePlan({ pallet: 'P1', fingerprint: 'abc', ts: 1000 }, {
  pallet: 'P1', fingerprint: 'abc', now: 2000, maxAge: 5000, queueHasUnknown: true,
}).reason, 'unknown-destination');

console.log('pass');
