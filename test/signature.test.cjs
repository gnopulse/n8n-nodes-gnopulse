const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { seal, unseal, verify } = require('../dist/lib/signature');

// Produced by the GnoPulse webhook signer.
const VECTOR = {
  secret: 'fixture',
  timestamp: '1800000000',
  body: Buffer.from('{"event":{"text":"你好"},"rule":{},"delivery":{}}'),
  signature: 'sha256=1908c18e50a78ed0459409aa7f9c248094b4031d14b7388459c34313a40964ba',
};
const NOW = Number(VECTOR.timestamp);
const OTHER_SIGNATURE = `sha256=${'0'.repeat(64)}`;

const verifyVector = ({ body = VECTOR.body, signature = VECTOR.signature, now = NOW } = {}) =>
  verify(VECTOR.secret, VECTOR.timestamp, signature, body, now);

describe('verify', () => {
  it('accepts a GnoPulse signature', () => {
    assert.equal(verifyVector(), true);
  });

  it('accepts either signature during a rotation', () => {
    assert.equal(verifyVector({ signature: `${OTHER_SIGNATURE},${VECTOR.signature}` }), true);
    assert.equal(verifyVector({ signature: `${VECTOR.signature}, ${OTHER_SIGNATURE}` }), true);
  });

  it('allows five minutes of clock skew', () => {
    assert.equal(verifyVector({ now: NOW + 300 }), true);
    assert.equal(verifyVector({ now: NOW + 301 }), false);
    assert.equal(verifyVector({ now: NOW - 301 }), false);
  });

  it('rejects a changed body', () => {
    assert.equal(verifyVector({ body: Buffer.concat([VECTOR.body, Buffer.from(' ')]) }), false);
    assert.equal(verifyVector({ body: JSON.parse(VECTOR.body) }), false);
  });

  it('rejects a malformed signature', () => {
    for (const signature of ['', 'sha256=aa', Array(3).fill(VECTOR.signature).join()]) {
      assert.equal(verifyVector({ signature }), false);
    }
  });
});

describe('seal', () => {
  const sealed = seal('secret', 'api-key', 'end_1');

  it('round trips', () => {
    assert.equal(unseal(sealed, 'api-key', 'end_1'), 'secret');
  });

  it('is bound to the key and the endpoint', () => {
    assert.throws(() => unseal(sealed, 'other-key', 'end_1'));
    assert.throws(() => unseal(sealed, 'api-key', 'end_2'));
  });

  it('detects tampering', () => {
    const bytes = Buffer.from(sealed, 'base64');
    bytes[bytes.length - 1] ^= 1;
    assert.throws(() => unseal(bytes.toString('base64'), 'api-key', 'end_1'));
  });
});
