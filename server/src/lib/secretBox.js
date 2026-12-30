const crypto = require('crypto');
const env = require('../config/env');

// Encryption at rest for stored logins (AES-256-GCM). The key is VAULT_KEY in the server's environment and nowhere else: without it
// nothing can be saved or read, and changing it makes the passwords already stored unreadable. `context` (the row's id) is bound into
// the ciphertext, so a value copied onto another row does not decrypt.

const configured = () => Boolean(env.vaultKey && env.vaultKey.length >= 32);
const key = () => crypto.createHash('sha256').update(env.vaultKey).digest();

function seal(text, context) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

/** The plain text, or null when it cannot be read with the current key. */
function open(sealed, context) {
  try {
    const [version, iv, tag, data] = String(sealed).split(':');
    if (version !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch (_err) {
    return null;
  }
}

module.exports = { configured, seal, open };
