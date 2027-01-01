'use strict';

// Run only from a trusted operator workstation with Firebase Admin credentials.
// Never expose this script or service-account credentials to the Android client.
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

function option(name) {
  const prefix = `--${name}=`;
  const item = process.argv.find(value => value.startsWith(prefix));
  return item ? item.slice(prefix.length).trim() : '';
}

async function main() {
  const email = option('email').toLowerCase();
  const reason = option('reason');
  const revoke = process.argv.includes('--revoke');
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || reason.length < 8) {
    throw new Error('Usage: node scripts/platform-admin-claim.js --email=user@example.com --reason="approved ticket" [--revoke]');
  }
  const operator = process.env.PLATFORM_ADMIN_OPERATOR;
  if (!operator || operator.trim().length < 3) {
    throw new Error('Set PLATFORM_ADMIN_OPERATOR to the responsible operator identity before running.');
  }

  initializeApp({ credential: applicationDefault() });
  const auth = getAuth();
  const db = getFirestore();
  const user = await auth.getUserByEmail(email);
  const previousClaims = user.customClaims || {};
  const nextClaims = { ...previousClaims };
  if (revoke) delete nextClaims.platformAdmin;
  else nextClaims.platformAdmin = true;

  await auth.setCustomUserClaims(user.uid, nextClaims);
  await db.collection('platformAdminAudit').add({
    targetUid: user.uid,
    targetEmail: user.email || email,
    action: revoke ? 'platform_admin_revoked' : 'platform_admin_granted',
    operator: operator.trim().slice(0, 160),
    reason: reason.slice(0, 300),
    createdAt: FieldValue.serverTimestamp()
  });
  process.stdout.write(JSON.stringify({
    success: true,
    action: revoke ? 'revoked' : 'granted',
    targetEmail: user.email || email,
    note: 'The user must refresh their Firebase ID token or sign in again for the claim to take effect.'
  }, null, 2) + '\n');
}

main().catch(error => {
  process.stderr.write((error.message || String(error)) + '\n');
  process.exitCode = 1;
});
