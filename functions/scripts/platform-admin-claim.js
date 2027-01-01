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
  const role = option('role') || 'platform_owner';
  const revoke = process.argv.includes('--revoke');
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || reason.length < 8 ||
      (!revoke && !['platform_owner', 'billing_admin', 'support_agent'].includes(role))) {
    throw new Error('Usage: node scripts/platform-admin-claim.js --email=user@example.com --role=platform_owner|billing_admin|support_agent --reason="approved ticket" [--revoke]');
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
  if (revoke) { delete nextClaims.platformAdmin; delete nextClaims.platformRole; }
  else { nextClaims.platformRole = role; if (role === 'platform_owner') nextClaims.platformAdmin = true; else delete nextClaims.platformAdmin; }
  const auditRef = db.collection('platformAdminAudit').doc();
  await auditRef.create({ targetUid: user.uid, targetEmail: user.email || email,
    action: revoke ? 'platform_role_revoked' : 'platform_role_grant_requested', role: revoke ? null : role,
    status: 'pending', operator: operator.trim().slice(0, 160), reason: reason.slice(0, 300),
    createdAt: FieldValue.serverTimestamp() });
  try {
    await auth.setCustomUserClaims(user.uid, nextClaims);
    await auditRef.update({ action: revoke ? 'platform_role_revoked' : 'platform_role_granted', status: 'applied', completedAt: FieldValue.serverTimestamp() });
  } catch (error) {
    await auditRef.update({ status: 'failed', errorCode: String(error.code || 'unknown').slice(0, 80), completedAt: FieldValue.serverTimestamp() });
    throw error;
  }
  process.stdout.write(JSON.stringify({
    success: true,
    action: revoke ? 'revoked' : 'granted',
    role: revoke ? null : role,
    targetEmail: user.email || email,
    note: 'The user must refresh their Firebase ID token or sign in again for the claim to take effect.'
  }, null, 2) + '\n');
}

main().catch(error => {
  process.stderr.write((error.message || String(error)) + '\n');
  process.exitCode = 1;
});
