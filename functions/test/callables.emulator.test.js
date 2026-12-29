'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const projectId = process.env.GCLOUD_PROJECT || 'demo-zarrin-local';
const authBase = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const authAdminBase = `http://127.0.0.1:9099/emulator/v1/projects/${projectId}/accounts`;
const callableBase = `http://127.0.0.1:5001/${projectId}/us-central1`;
const apiKey = 'fake-api-key';

async function createVerifiedUser(label) {
  const email = `${label}-${crypto.randomUUID()}@example.test`;
  const password = 'Test-only-Password-123!';
  const signup = await fetch(`${authBase}/accounts:signUp?key=${apiKey}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const signupText = await signup.text();
  assert.equal(signup.ok, true, signupText);
  const account = JSON.parse(signupText);

  // The Auth Emulator admin endpoint is the supported way to mark a test
  // account verified; the public accounts:update API cannot grant this flag.
  const verify = await fetch(`${authAdminBase}/${account.localId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ emailVerified: true })
  });
  const verifyText = await verify.text();
  assert.equal(verify.ok, true, verifyText);

  const signin = await fetch(`${authBase}/accounts:signInWithPassword?key=${apiKey}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const signinText = await signin.text();
  assert.equal(signin.ok, true, signinText);
  const verified = JSON.parse(signinText);
  return { email, idToken: verified.idToken, uid: verified.localId };
}

async function call(name, idToken, data) {
  const response = await fetch(`${callableBase}/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({ data })
  });
  const body = await response.json();
  return { status: response.status, body };
}

test('trusted callable lifecycle: shop, invitation, membership audit and five-device limit', async () => {
  const owner = await createVerifiedUser('owner');
  const invited = await createVerifiedUser('staff');
  const created = await call('createShop', owner.idToken, { name: 'Zarrin Emulator Shop' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const shopId = created.body.result.shopId;
  assert.ok(shopId);

  const invite = await call('createInvite', owner.idToken, {
    shopId,
    email: invited.email,
    permissions: { 'records.read_all': true, 'records.create': true, 'devices.register': true, 'devices.heartbeat': true }
  });
  assert.equal(invite.status, 200, JSON.stringify(invite.body));
  const inviteId = invite.body.result.inviteId;
  assert.ok(inviteId);

  const revokedInvite = await call('createInvite', owner.idToken, {
    shopId, email: `revoke-${crypto.randomUUID()}@example.test`,
    permissions: { 'records.read_all': true }
  });
  assert.equal(revokedInvite.status, 200, JSON.stringify(revokedInvite.body));
  const revokeInviteResult = await call('revokeInvite', owner.idToken, {
    shopId, inviteId: revokedInvite.body.result.inviteId
  });
  assert.equal(revokeInviteResult.status, 200, JSON.stringify(revokeInviteResult.body));

  const shopUpdate = await call('updateShop', owner.idToken, {
    shopId, change: { name: 'Zarrin Emulator Shop Updated', phone: '+3580000000' }
  });
  assert.equal(shopUpdate.status, 200, JSON.stringify(shopUpdate.body));

  const escalated = await call('createInvite', owner.idToken, {
    shopId, email: `elevated-${crypto.randomUUID()}@example.test`,
    permissions: { 'devices.revoke': true }
  });
  assert.notEqual(escalated.status, 200);

  const wrongAccount = await createVerifiedUser('intruder');
  const denied = await call('acceptInvite', wrongAccount.idToken, { shopId, inviteId });
  assert.notEqual(denied.status, 200);

  const accepted = await call('acceptInvite', invited.idToken, { shopId, inviteId });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.result.accepted, true);

  const selfChange = await call('updateMemberAccess', owner.idToken, {
    shopId, targetUid: owner.uid, change: { status: 'suspended' }
  });
  assert.notEqual(selfChange.status, 200);

  const accessChange = await call('updateMemberAccess', owner.idToken, {
    shopId, targetUid: invited.uid, change: { status: 'suspended' }
  });
  assert.equal(accessChange.status, 200, JSON.stringify(accessChange.body));

  const suspendedRegistration = await call('registerDevice', invited.idToken, {
    shopId, deviceKey: crypto.randomUUID(), appVersion: 'test'
  });
  assert.notEqual(suspendedRegistration.status, 200);

  const slots = [];
  const deviceKeys = [];
  for (let i = 0; i < 5; i++) {
    const deviceKey = crypto.randomUUID();
    const result = await call('registerDevice', owner.idToken, {
      shopId, deviceKey, appVersion: 'test'
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    slots.push(result.body.result.slotId);
    deviceKeys.push(deviceKey);
  }
  assert.equal(new Set(slots).size, 5);

  const heartbeat = await call('heartbeatDevice', owner.idToken, {
    shopId, slotId: slots[0], deviceKey: deviceKeys[0], appVersion: 'test-2'
  });
  assert.equal(heartbeat.status, 200, JSON.stringify(heartbeat.body));
  const sixth = await call('registerDevice', owner.idToken, {
    shopId, deviceKey: crypto.randomUUID(), appVersion: 'test'
  });
  assert.notEqual(sixth.status, 200);
  assert.match(JSON.stringify(sixth.body), /resource-exhausted|ظرفیت پنج دستگاه/);

  const revoke = await call('revokeDevice', owner.idToken, { shopId, slotId: slots[0] });
  assert.equal(revoke.status, 200, JSON.stringify(revoke.body));
  const replacement = await call('registerDevice', owner.idToken, {
    shopId, deviceKey: crypto.randomUUID(), appVersion: 'test'
  });
  assert.equal(replacement.status, 200, JSON.stringify(replacement.body));
});
