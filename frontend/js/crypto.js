const OfflineCrypto = {
  async ensureKeyPair() {
    let privateJwk = await OfflineDB.getMeta('ecdsa_private_jwk');
    let publicJwk = await OfflineDB.getMeta('ecdsa_public_jwk');

    if (!privateJwk || !publicJwk) {
      const keyPair = await window.crypto.subtle.generateKey(
        {
          name: 'ECDSA',
          namedCurve: 'P-256'
        },
        true,
        ['sign', 'verify']
      );
      privateJwk = await window.crypto.subtle.exportKey('jwk', keyPair.privateKey);
      publicJwk = await window.crypto.subtle.exportKey('jwk', keyPair.publicKey);
      await OfflineDB.setMeta('ecdsa_private_jwk', privateJwk);
      await OfflineDB.setMeta('ecdsa_public_jwk', publicJwk);
    }

    return { privateJwk, publicJwk };
  },

  async signPayload(payloadString) {
    const { privateJwk } = await this.ensureKeyPair();
    const privateKey = await window.crypto.subtle.importKey(
      'jwk',
      privateJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    );

    const enc = new TextEncoder().encode(payloadString);
    const sigBuffer = await window.crypto.subtle.sign(
      { name: 'ECDSA', hash: { name: 'SHA-256' } },
      privateKey,
      enc
    );

    const bytes = new Uint8Array(sigBuffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
};
