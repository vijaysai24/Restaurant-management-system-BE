// utils/passwords.js
// Passwords are never saved as plain text. We save a "hash": a scrambled value
// that cannot be turned back into the password. At login we hash what was typed
// and compare the two hashes.
//
// This uses scrypt from Node's built-in crypto module, so no extra package is needed.
// Saved format:  scrypt$<salt>$<hash>   (both in hex)

const crypto = require('crypto');

const KEY_LENGTH = 64;

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LENGTH, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

async function hashPassword(password) {
  // A random salt makes two users with the same password get different hashes
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(String(password), salt);
  return `scrypt$${salt}$${key.toString('hex')}`;
}

async function verifyPassword(password, savedHash) {
  const [method, salt, hash] = String(savedHash || '').split('$');
  if (method !== 'scrypt' || !salt || !hash) return false;

  const expected = Buffer.from(hash, 'hex');
  const actual = await scrypt(String(password), salt);
  // timingSafeEqual compares in constant time, so the time taken gives nothing away
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// Sign-in tokens are random. Only their SHA-256 hash is stored in the database,
// so a copy of the database cannot be used to sign in as someone.
function createToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

module.exports = { hashPassword, verifyPassword, createToken, hashToken };
