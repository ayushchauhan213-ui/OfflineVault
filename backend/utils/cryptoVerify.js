const crypto = require('crypto');

/**
 * Verifies an ECDSA P-256 signature created in the browser via Web Crypto API
 * (subtle.sign({ name: 'ECDSA', hash: { name: 'SHA-256' } }, privateKey, data))
 * against the sender's stored JWK public key.
 */
function verifyOfflineSignature(payloadString, signatureB64, publicKeyJwkString) {
  try {
    if (!payloadString || !signatureB64 || !publicKeyJwkString) {
      return false;
    }
    const jwk = typeof publicKeyJwkString === 'string'
      ? JSON.parse(publicKeyJwkString)
      : publicKeyJwkString;

    const publicKey = crypto.createPublicKey({
      key: jwk,
      format: 'jwk'
    });

    const sigBuffer = Buffer.from(signatureB64, 'base64');
    return crypto.verify(
      'sha256',
      Buffer.from(payloadString, 'utf8'),
      {
        key: publicKey,
        dsaEncoding: 'ieee-p1363'
      },
      sigBuffer
    );
  } catch (err) {
    console.error('Signature verification error:', err.message);
    return false;
  }
}

module.exports = { verifyOfflineSignature };
