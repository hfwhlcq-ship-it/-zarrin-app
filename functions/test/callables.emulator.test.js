'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

const projectId = process.env.GCLOUD_PROJECT || 'demo-zarrin-local';
const authBase = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const adminApp = initializeApp({ projectId }, 'callable-emulator-tests');
const adminAuth = getAuth(adminApp);
const adminDb = getFirestore(adminApp);
const callableBase = `http://127.0.0.1:5001/${projectId}/us-central1`;
const apiKey = 'fake-api-key';

async function createVerifiedUser(label, customClaims = {}) {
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

  // Use the Admin SDK against the local Auth Emulator to verify test users.
  await adminAuth.updateUser(account.localId, { emailVerified: true });
  if (Object.keys(customClaims).length) await adminAuth.setCustomUserClaims(account.localId, customClaims);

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

const testDeviceCredentials = new Map();

async function call(name, idToken, data) {
  let payload = { ...data };
  if (['saveFinancialRecord', 'loadShopRecords', 'loadShopAudit'].includes(name) && payload.shopId) {
    const cacheKey = `${payload.shopId}:${idToken}`;
    let credentials = testDeviceCredentials.get(cacheKey);
    if (!credentials) {
      const deviceKey = crypto.randomUUID() + crypto.randomUUID();
      const registered = await fetch(`${callableBase}/registerDevice`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ data: { shopId: payload.shopId, deviceKey, appVersion: 'emulator-test' } })
      });
      const registration = await registered.json();
      if (registered.ok) {
        credentials = { deviceKey, deviceSlotId: registration.result.slotId };
        testDeviceCredentials.set(cacheKey, credentials);
      }
    }
    if (credentials) payload = { ...payload, ...credentials };
  }
  const response = await fetch(`${callableBase}/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({ data: payload })
  });
  const body = await response.json();
  if (name === 'registerDevice' && response.ok) {
    testDeviceCredentials.set(`${payload.shopId}:${idToken}`, {
      deviceKey: payload.deviceKey, deviceSlotId: body.result.slotId
    });
  }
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

  // Tenant isolation: a user who belongs to shop A must not write into shop B.
  const secondShop = await call('createShop', invited.idToken, { name: 'Independent Emulator Shop' });
  assert.equal(secondShop.status, 200, JSON.stringify(secondShop.body));
  const foreignShopId = secondShop.body.result.shopId;
  const crossTenantWrite = await call('saveFinancialRecord', owner.idToken, {
    shopId: foreignShopId, recordId: 'cross-tenant-record-001', recordType: 'journal',
    operationId: 'cross-tenant-op-0001', payload: {
      currency: 'IRR_TOMAN', debit: 100, credit: 100,
      lines: [
        { accountCode: 'CASH', debit: 100, credit: 0 },
        { accountCode: 'GOLD_SALES', debit: 0, credit: 100 }
      ]
    }
  });
  assert.notEqual(crossTenantWrite.status, 200, 'a member of another shop must not write financial records');
  const crossTenantShopUpdate = await call('updateShop', owner.idToken, {
    shopId: foreignShopId, change: { name: 'Unauthorized Rename' }
  });
  assert.notEqual(crossTenantShopUpdate.status, 200, 'a member of another shop must not change shop settings');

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
  const memberDirectory = await call('listShopMembers', owner.idToken, { shopId });
  assert.equal(memberDirectory.status, 200, JSON.stringify(memberDirectory.body));
  assert.equal(memberDirectory.body.result.members.length, 2);
  assert.equal(memberDirectory.body.result.capabilities.canUpdatePermissions, true);
  assert.ok(memberDirectory.body.result.capabilities.grantablePermissions.includes('records.update'));
  const permissionPatch = await call('updateMemberAccess', owner.idToken, {
    shopId, targetUid: invited.uid, change: { permissions: { 'records.update': false } }
  });
  assert.equal(permissionPatch.status, 200, JSON.stringify(permissionPatch.body));
  const updatedDirectory = await call('listShopMembers', owner.idToken, { shopId });
  assert.equal(updatedDirectory.status, 200, JSON.stringify(updatedDirectory.body));
  const updatedInvitedMember = updatedDirectory.body.result.members.find(member => member.uid === invited.uid);
  assert.equal(updatedInvitedMember.permissions['records.update'], false,
    'permission editor must persist a targeted permission patch without dropping unrelated grants');
  const deniedEscalation = await call('updateMemberAccess', invited.idToken, {
    shopId, targetUid: owner.uid, change: { permissions: { 'records.update': true } }
  });
  assert.notEqual(deniedEscalation.status, 200, 'a member cannot change the owner permissions or escalate access');
  const invalidMemberCursor = await call('listShopMembers', owner.idToken, { shopId, afterId: 'missing-member-cursor' });
  assert.notEqual(invalidMemberCursor.status, 200, 'unknown member cursors must be rejected');

  // Exact page-size and page-size-plus-one cases must not produce an empty phantom page.
  async function seedMemberPaginationShop(extraMembers, label) {
    const createdShop = await call('createShop', owner.idToken, { name: label });
    assert.equal(createdShop.status, 200, JSON.stringify(createdShop.body));
    const paginationShopId = createdShop.body.result.shopId;
    const batch = adminDb.batch();
    const createdAt = Timestamp.fromMillis(1700000000000);
    for (let index = 0; index < extraMembers; index++) {
      const uid = `pagination-${extraMembers}-${String(index).padStart(3, '0')}`;
      const memberRef = adminDb.doc(`shops/${paginationShopId}/members/${uid}`);
      batch.create(memberRef, {
        uid, email: `${uid}@example.test`, role: 'member', status: 'active',
        permissions: { 'records.read_all': true }, createdAt, updatedAt: createdAt
      });
    }
    await batch.commit();
    return paginationShopId;
  }
  const exactlyFullShopId = await seedMemberPaginationShop(99, 'Exactly One Hundred Members');
  const exactlyFullPage = await call('listShopMembers', owner.idToken, { shopId: exactlyFullShopId });
  assert.equal(exactlyFullPage.status, 200, JSON.stringify(exactlyFullPage.body));
  assert.equal(exactlyFullPage.body.result.members.length, 100);
  assert.equal(exactlyFullPage.body.result.hasMore, false,
    'exactly 100 members must not advertise an empty next page');
  assert.equal(exactlyFullPage.body.result.nextAfter, null);

  const overflowShopId = await seedMemberPaginationShop(100, 'One Hundred And One Members');
  const overflowFirstPage = await call('listShopMembers', owner.idToken, { shopId: overflowShopId });
  assert.equal(overflowFirstPage.status, 200, JSON.stringify(overflowFirstPage.body));
  assert.equal(overflowFirstPage.body.result.members.length, 100);
  assert.equal(overflowFirstPage.body.result.hasMore, true);
  assert.ok(overflowFirstPage.body.result.nextAfter);
  const overflowSecondPage = await call('listShopMembers', owner.idToken, {
    shopId: overflowShopId, afterId: overflowFirstPage.body.result.nextAfter
  });
  assert.equal(overflowSecondPage.status, 200, JSON.stringify(overflowSecondPage.body));
  assert.equal(overflowSecondPage.body.result.members.length, 1);
  assert.equal(overflowSecondPage.body.result.hasMore, false);
  assert.equal(overflowSecondPage.body.result.nextAfter, null);
  const paginatedIds = [
    ...overflowFirstPage.body.result.members.map(member => member.uid),
    ...overflowSecondPage.body.result.members.map(member => member.uid)
  ];
  assert.equal(new Set(paginatedIds).size, 101, 'cursor pagination must not duplicate or skip members');

  async function seedRecordPaginationShop(recordCount, label) {
    const createdShop = await call('createShop', owner.idToken, { name: label });
    assert.equal(createdShop.status, 200, JSON.stringify(createdShop.body));
    const paginationShopId = createdShop.body.result.shopId;
    const batch = adminDb.batch();
    for (let index = 0; index < recordCount; index++) {
      const recordId = `record-page-${String(index).padStart(3, '0')}`;
      batch.create(adminDb.doc(`shops/${paginationShopId}/records/${recordId}`), {
        shopId: paginationShopId, type: 'transaction',
        data: { kind: 'sale', total: 100 }, revision: 1
      });
    }
    await batch.commit();
    return paginationShopId;
  }
  const exactlyFullRecordsShopId = await seedRecordPaginationShop(200, 'Exactly Two Hundred Records');
  const exactlyFullRecords = await call('loadShopRecords', owner.idToken, { shopId: exactlyFullRecordsShopId });
  assert.equal(exactlyFullRecords.status, 200, JSON.stringify(exactlyFullRecords.body));
  assert.equal(exactlyFullRecords.body.result.records.length, 200);
  assert.equal(exactlyFullRecords.body.result.hasMore, false,
    'exactly 200 records must not advertise an empty next page');
  assert.equal(exactlyFullRecords.body.result.nextAfter, null);

  const overflowRecordsShopId = await seedRecordPaginationShop(201, 'Two Hundred And One Records');
  const overflowRecordsFirst = await call('loadShopRecords', owner.idToken, { shopId: overflowRecordsShopId });
  assert.equal(overflowRecordsFirst.status, 200, JSON.stringify(overflowRecordsFirst.body));
  assert.equal(overflowRecordsFirst.body.result.records.length, 200);
  assert.equal(overflowRecordsFirst.body.result.hasMore, true);
  assert.ok(overflowRecordsFirst.body.result.nextAfter);
  const overflowRecordsSecond = await call('loadShopRecords', owner.idToken, {
    shopId: overflowRecordsShopId, afterId: overflowRecordsFirst.body.result.nextAfter
  });
  assert.equal(overflowRecordsSecond.status, 200, JSON.stringify(overflowRecordsSecond.body));
  assert.equal(overflowRecordsSecond.body.result.records.length, 1);
  assert.equal(overflowRecordsSecond.body.result.hasMore, false);
  assert.equal(overflowRecordsSecond.body.result.nextAfter, null);
  const paginatedRecordIds = [
    ...overflowRecordsFirst.body.result.records.map(record => record.id),
    ...overflowRecordsSecond.body.result.records.map(record => record.id)
  ];
  assert.equal(new Set(paginatedRecordIds).size, 201,
    'financial record cursor pagination must not duplicate or skip records');
  assert.ok(memberDirectory.body.result.members.some(member => member.uid === invited.uid && member.email === invited.email));
  assert.equal(Object.hasOwn(memberDirectory.body.result.members[0], 'deviceKey'), false);
  const memberDirectoryDenied = await call('listShopMembers', invited.idToken, { shopId });
  assert.notEqual(memberDirectoryDenied.status, 200, 'members without members.read must not enumerate shop users');
  const duplicateMemberInvite = await call('createInvite', owner.idToken, {
    shopId, email: invited.email, permissions: { 'records.read_all': true }
  });
  assert.notEqual(duplicateMemberInvite.status, 200, 'an existing member must not receive a new invitation');
  const memberJournal = await call('saveFinancialRecord', invited.idToken, {
    shopId, recordId: 'journal-member-denied', recordType: 'journal',
    operationId: 'op-financial-member-0001', payload: {
      currency: 'IRR_TOMAN', debit: 100, credit: 100,
      lines: [
        { accountCode: 'CASH', debit: 100, credit: 0 },
        { accountCode: 'GOLD_SALES', debit: 0, credit: 100 }
      ]
    }
  });
  assert.notEqual(memberJournal.status, 200);

  const journalPayload = {
    currency: 'IRR_TOMAN', debit: 1000, credit: 1000,
    lines: [
      { accountCode: 'CASH', debit: 1000, credit: 0 },
      { accountCode: 'GOLD_SALES', debit: 0, credit: 1000 }
    ], sourceId: 'invoice-1'
  };
  const savedJournal = await call('saveFinancialRecord', owner.idToken, {
    shopId, recordId: 'journal-invoice-1', recordType: 'journal',
    operationId: 'op-financial-0001', payload: journalPayload
  });
  assert.equal(savedJournal.status, 200, JSON.stringify(savedJournal.body));
  assert.equal(savedJournal.body.result.revision, 1);
  const duplicateJournal = await call('saveFinancialRecord', owner.idToken, {
    shopId, recordId: 'journal-invoice-1', recordType: 'journal',
    operationId: 'op-financial-0001', payload: journalPayload
  });
  assert.equal(duplicateJournal.status, 200, JSON.stringify(duplicateJournal.body));
  assert.equal(duplicateJournal.body.result.duplicate, true);
  const revisedJournal = await call('saveFinancialRecord', owner.idToken, {
    shopId, recordId: 'journal-invoice-1', recordType: 'journal',
    operationId: 'op-financial-0002', expectedRevision: 1,
    payload: { ...journalPayload, memo: 'reconciled' }
  });
  assert.equal(revisedJournal.status, 200, JSON.stringify(revisedJournal.body));
  assert.equal(revisedJournal.body.result.revision, 2);
  const staleJournal = await call('saveFinancialRecord', owner.idToken, {
    shopId, recordId: 'journal-invoice-1', recordType: 'journal',
    operationId: 'op-financial-0003', expectedRevision: 1, payload: journalPayload
  });
  assert.notEqual(staleJournal.status, 200);
  const unbalancedJournal = await call('saveFinancialRecord', owner.idToken, {
    shopId, recordId: 'journal-bad-1', recordType: 'journal',
    operationId: 'op-financial-0004',
    payload: { ...journalPayload, debit: 1000, credit: 999 }
  });
  assert.notEqual(unbalancedJournal.status, 200);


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

  // Use a dedicated empty shop so earlier financial calls cannot consume device slots.
  const deviceLimitShop = await call('createShop', owner.idToken, {
    name: 'Isolated Five Device Limit Shop'
  });
  assert.equal(deviceLimitShop.status, 200, JSON.stringify(deviceLimitShop.body));
  const deviceLimitShopId = deviceLimitShop.body.result.shopId;
  const slots = [];
  const deviceKeys = [];
  for (let i = 0; i < 5; i++) {
    const deviceKey = crypto.randomUUID() + crypto.randomUUID();
    const result = await call('registerDevice', owner.idToken, {
      shopId: deviceLimitShopId, deviceKey, appVersion: 'test'
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    slots.push(result.body.result.slotId);
    deviceKeys.push(deviceKey);
  }
  assert.equal(new Set(slots).size, 5);

  const heartbeat = await call('heartbeatDevice', owner.idToken, {
    shopId: deviceLimitShopId, slotId: slots[0], deviceKey: deviceKeys[0], appVersion: 'test-2'
  });
  assert.equal(heartbeat.status, 200, JSON.stringify(heartbeat.body));
  const sixth = await call('registerDevice', owner.idToken, {
    shopId: deviceLimitShopId, deviceKey: crypto.randomUUID() + crypto.randomUUID(), appVersion: 'test'
  });
  assert.notEqual(sixth.status, 200);
  assert.match(JSON.stringify(sixth.body), /RESOURCE_EXHAUSTED|ظرفیت (?:پنج|5) دستگاه/i);

  const revoke = await call('revokeDevice', owner.idToken, {
    shopId: deviceLimitShopId, slotId: slots[0]
  });
  assert.equal(revoke.status, 200, JSON.stringify(revoke.body));
  const releasedSlot = await call('releaseRevokedDeviceSlot', owner.idToken, {
    shopId: deviceLimitShopId, slotId: slots[0], reason: 'تعویض دستگاه آزمایشی'
  });
  assert.equal(releasedSlot.status, 200, JSON.stringify(releasedSlot.body));
  const replacement = await call('registerDevice', owner.idToken, {
    shopId: deviceLimitShopId, deviceKey: crypto.randomUUID() + crypto.randomUUID(), appVersion: 'test'
  });
  assert.equal(replacement.status, 200, JSON.stringify(replacement.body));

  // A plan downgrade must enforce the new limit against already-active slots,
  // including slots whose index is now above the limit.
  const downgradeShop = await call('createShop', owner.idToken, { name: 'Device Limit Downgrade Shop' });
  assert.equal(downgradeShop.status, 200, JSON.stringify(downgradeShop.body));
  const downgradeShopId = downgradeShop.body.result.shopId;
  const downgradeSlots = [];
  for (let index = 0; index < 3; index++) {
    const registered = await call('registerDevice', owner.idToken, {
      shopId: downgradeShopId, deviceKey: crypto.randomUUID() + crypto.randomUUID(), appVersion: 'test'
    });
    assert.equal(registered.status, 200, JSON.stringify(registered.body));
    downgradeSlots.push(registered.body.result.slotId);
  }
  assert.deepEqual(downgradeSlots, ['slot-1', 'slot-2', 'slot-3']);
  const freeFirstSlot = await call('revokeDevice', owner.idToken, {
    shopId: downgradeShopId, slotId: 'slot-1'
  });
  assert.equal(freeFirstSlot.status, 200, JSON.stringify(freeFirstSlot.body));
  const releaseFirstSlot = await call('releaseRevokedDeviceSlot', owner.idToken, {
    shopId: downgradeShopId, slotId: 'slot-1', reason: 'آزادسازی برای کاهش سقف'
  });
  assert.equal(releaseFirstSlot.status, 200, JSON.stringify(releaseFirstSlot.body));
  await adminDb.doc(`shops/${downgradeShopId}`).update({ 'subscription.deviceLimit': 2 });

  const blockedOverLimitRegistration = await call('registerDevice', owner.idToken, {
    shopId: downgradeShopId, deviceKey: crypto.randomUUID() + crypto.randomUUID(), appVersion: 'test'
  });
  assert.notEqual(blockedOverLimitRegistration.status, 200,
    'a free lower-numbered slot must not bypass the active-device count after a plan downgrade');

  const blockedOverLimitRead = await call('loadShopRecords', owner.idToken, { shopId: downgradeShopId });
  assert.notEqual(blockedOverLimitRead.status, 200,
    'an active device in a slot above the downgraded limit must not read financial records');
  const blockedOverLimitWrite = await call('saveFinancialRecord', owner.idToken, {
    shopId: downgradeShopId, recordId: 'tx-downgrade-blocked-1', recordType: 'transaction',
    operationId: 'device-downgrade-blocked-0001',
    payload: { id: 7001, kind: 'sale', date: '2027-01-02', total: 100 }
  });
  assert.notEqual(blockedOverLimitWrite.status, 200,
    'an active device in a slot above the downgraded limit must not write financial records');

  const ownerDeviceList = await call('listShopDevices', owner.idToken, { shopId: downgradeShopId });
  assert.equal(ownerDeviceList.status, 200, JSON.stringify(ownerDeviceList.body));
  assert.equal(ownerDeviceList.body.result.deviceLimit, 2);
  assert.equal(ownerDeviceList.body.result.activeCount, 2);
  assert.ok(ownerDeviceList.body.result.devices.some(device =>
    device.slotId === 'slot-3' && device.status === 'active'),
  'shop owners must see over-limit active slots so they can revoke them');
  assert.equal(ownerDeviceList.body.result.devices.find(device => device.slotId === 'slot-3').withinPlanLimit, false,
    'shop device list must explicitly flag slots outside the current plan');

  const platformOwner = await createVerifiedUser('device-limit-platform-owner', { platformAdmin: true });
  const platformDeviceList = await call('listPlatformShopDevices', platformOwner.idToken, { shopId: downgradeShopId });
  assert.equal(platformDeviceList.status, 200, JSON.stringify(platformDeviceList.body));
  assert.ok(platformDeviceList.body.result.devices.some(device => device.slotId === 'slot-3'),
    'platform device inventory must include slots above the current plan limit');
  assert.equal(platformDeviceList.body.result.devices.find(device => device.slotId === 'slot-3').withinPlanLimit, false);
  assert.equal(Object.hasOwn(platformDeviceList.body.result.devices.find(device => device.slotId === 'slot-3'), 'deviceKey'), false);
});


test('server-side subscription lifecycle is enforced and platform-admin only', async () => {
  const owner = await createVerifiedUser('subscription-owner');
  const admin = await createVerifiedUser('platform-admin', { platformAdmin: true });
  const created = await call('createShop', owner.idToken, { name: 'Subscription Test Shop' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const shopId = created.body.result.shopId;

  const initial = await call('getShopSubscription', owner.idToken, { shopId });
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.equal(initial.body.result.plan, 'trial');
  assert.equal(initial.body.result.status, 'active');
  assert.equal(initial.body.result.deviceLimit, 5);

  const unauthorized = await call('setShopSubscription', owner.idToken, {
    shopId, plan: 'annual', status: 'active', reason: 'should not be allowed'
  });
  assert.notEqual(unauthorized.status, 200, 'shop owner must not self-issue a commercial entitlement');

  const activated = await call('setShopSubscription', admin.idToken, {
    shopId, plan: 'monthly', status: 'active', reason: 'manual test activation'
  });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  const renewed = await call('getShopSubscription', owner.idToken, { shopId });
  assert.equal(renewed.body.result.plan, 'monthly');
  assert.equal(renewed.body.result.status, 'active');

  // Expiry is evaluated against trusted server time, not any client-provided clock.
  await adminDb.doc(`shops/${shopId}`).update({
    'subscription.expiresAt': Timestamp.fromMillis(Date.now() - 60_000)
  });
  const expiredStatus = await call('getShopSubscription', owner.idToken, { shopId });
  assert.equal(expiredStatus.status, 200, JSON.stringify(expiredStatus.body));
  assert.equal(expiredStatus.body.result.status, 'expired');
  const expiredWrite = await call('updateShop', owner.idToken, {
    shopId, change: { name: 'Must Not Update After Expiry' }
  });
  assert.notEqual(expiredWrite.status, 200,
    'an expired entitlement must block trusted operations regardless of client clock');

  // Only a trusted platform-admin renewal restores access.
  const expiryRenewal = await call('setShopSubscription', admin.idToken, {
    shopId, plan: 'monthly', status: 'active', reason: 'renew after expiry'
  });
  assert.equal(expiryRenewal.status, 200, JSON.stringify(expiryRenewal.body));
  const afterRenewal = await call('updateShop', owner.idToken, {
    shopId, change: { name: 'Updated After Server Renewal' }
  });
  assert.equal(afterRenewal.status, 200, JSON.stringify(afterRenewal.body));

  const suspended = await call('setShopSubscription', admin.idToken, {
    shopId, plan: 'monthly', status: 'suspended', reason: 'test suspension'
  });
  assert.equal(suspended.status, 200, JSON.stringify(suspended.body));
  const status = await call('getShopSubscription', owner.idToken, { shopId });
  assert.equal(status.body.result.status, 'suspended');

  const blocked = await call('updateShop', owner.idToken, {
    shopId, change: { name: 'Must Not Update While Suspended' }
  });
  assert.notEqual(blocked.status, 200, 'suspended subscription must block trusted shop operations');

  const revoked = await call('setShopSubscription', admin.idToken, {
    shopId, plan: 'monthly', status: 'revoked', reason: 'test revocation'
  });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  const revokedStatus = await call('getShopSubscription', owner.idToken, { shopId });
  assert.equal(revokedStatus.body.result.status, 'revoked');
  const revokedWrite = await call('updateShop', owner.idToken, {
    shopId, change: { name: 'Must Not Update After Revocation' }
  });
  assert.notEqual(revokedWrite.status, 200, 'revoked subscription must block trusted shop operations');
});


test('platform roles separate support read-only access from billing and owner permissions', async () => {
  const owner = await createVerifiedUser('platform-overview-owner');
  const admin = await createVerifiedUser('platform-overview-admin', { platformAdmin: true });
  const billing = await createVerifiedUser('platform-overview-billing', { platformRole: 'billing_admin' });
  const support = await createVerifiedUser('platform-overview-support', { platformRole: 'support_agent' });
  const outsider = await createVerifiedUser('platform-overview-outsider');
  const created = await call('createShop', owner.idToken, { name: 'Private Gold Shop' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const shopId = created.body.result.shopId;
  const denied = await call('listPlatformShops', outsider.idToken, { pageSize: 50 });
  assert.notEqual(denied.status, 200);
  const supportProfile = await call('getPlatformAdminProfile', support.idToken, {});
  assert.equal(supportProfile.status, 200, JSON.stringify(supportProfile.body));
  assert.equal(supportProfile.body.result.canManageSubscriptions, false);
  const supportList = await call('listPlatformShops', support.idToken, { pageSize: 50 });
  assert.equal(supportList.status, 200, JSON.stringify(supportList.body));
  const supportShop = supportList.body.result.shops.find(row => row.shopId === shopId);
  assert.ok(supportShop);
  assert.equal(supportShop.plan, null);
  const supportWrite = await call('setShopSubscription', support.idToken, {
    shopId, plan: 'annual', status: 'active', reason: 'support must not change billing'
  });
  assert.notEqual(supportWrite.status, 200);
  for (const manager of [admin, billing]) {
    const profile = await call('getPlatformAdminProfile', manager.idToken, {});
    assert.equal(profile.status, 200, JSON.stringify(profile.body));
    assert.equal(profile.body.result.canManageSubscriptions, true);
    const listed = await call('listPlatformShops', manager.idToken, { pageSize: 50 });
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const shop = listed.body.result.shops.find(row => row.shopId === shopId);
    assert.ok(shop);
    assert.equal(shop.name, 'Private Gold Shop');
    assert.equal(shop.plan, 'trial');
    for (const forbidden of ['records', 'transactions', 'balances', 'customers', 'auditLogs', 'ownerUid']) {
      assert.equal(Object.hasOwn(shop, forbidden), false);
    }
  }
  const activated = await call('setShopSubscription', billing.idToken, {
    shopId, plan: 'monthly', status: 'active', reason: 'billing role activation'
  });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  const pageOne = await call('listPlatformShops', admin.idToken, { pageSize: 1 });
  assert.equal(pageOne.status, 200, JSON.stringify(pageOne.body));
  assert.equal(pageOne.body.result.shops.length, 1);
  assert.ok(pageOne.body.result.nextCursor);
  const pageTwo = await call('listPlatformShops', admin.idToken, { pageSize: 1, cursor: pageOne.body.result.nextCursor });
  assert.equal(pageTwo.status, 200, JSON.stringify(pageTwo.body));
  assert.notEqual(pageTwo.body.result.shops[0].shopId, pageOne.body.result.shops[0].shopId);
  const filtered = await call('listPlatformShops', admin.idToken, { pageSize: 50, search: 'private gold', plan: 'monthly' });
  assert.equal(filtered.status, 200, JSON.stringify(filtered.body));
  assert.ok(filtered.body.result.shops.some(row => row.shopId === shopId));
});


test('only the shop owner can release a revoked device slot for replacement', async () => {
  const owner = await createVerifiedUser('device-replace-owner');
  const staff = await createVerifiedUser('device-replace-staff');
  const created = await call('createShop', owner.idToken, { name: 'Device Replacement Test Shop' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const shopId = created.body.result.shopId;
  const invite = await call('createInvite', owner.idToken, {
    shopId, email: staff.email, permissions: {
      'records.read_all': true, 'records.create': true, 'records.update': true,
      'accounting.post': true, 'audit.read': true,
      'devices.register': true, 'devices.heartbeat': true
    }
  });
  assert.equal(invite.status, 200, JSON.stringify(invite.body));
  const accepted = await call('acceptInvite', staff.idToken, { shopId, inviteId: invite.body.result.inviteId });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const registered = await call('registerDevice', owner.idToken, {
    shopId, deviceKey: 'replace-device-key-owner-123456', appVersion: 'test'
  });
  assert.equal(registered.status, 200, JSON.stringify(registered.body));
  const revoked = await call('revokeDevice', owner.idToken, { shopId, slotId: registered.body.result.slotId });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  const denied = await call('releaseRevokedDeviceSlot', staff.idToken, {
    shopId, slotId: registered.body.result.slotId, reason: 'گوشی گم شده'
  });
  assert.notEqual(denied.status, 200, 'staff must not release a revoked device slot');
  const released = await call('releaseRevokedDeviceSlot', owner.idToken, {
    shopId, slotId: registered.body.result.slotId, reason: 'تعویض گوشی مالک'
  });
  assert.equal(released.status, 200, JSON.stringify(released.body));
  const replacement = await call('registerDevice', staff.idToken, {
    shopId, deviceKey: 'replace-device-key-new-phone-123456', appVersion: 'test'
  });
  assert.equal(replacement.status, 200, JSON.stringify(replacement.body));
  assert.equal(replacement.body.result.slotId, registered.body.result.slotId);
});

test('platform owner can inspect and revoke or restore shop devices with audit reason', async () => {
  const owner = await createVerifiedUser('platform-device-shop-owner');
  const platformOwner = await createVerifiedUser('platform-device-admin', { platformAdmin: true });
  const billing = await createVerifiedUser('platform-device-billing', { platformRole: 'billing_admin' });
  const support = await createVerifiedUser('platform-device-support', { platformRole: 'support_agent' });
  const created = await call('createShop', owner.idToken, { name: 'Platform Device Shop' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const shopId = created.body.result.shopId;
  const registered = await call('registerDevice', owner.idToken, {
    shopId, deviceKey: 'platform-device-key-123456789', appVersion: '1.2.3', deviceName: 'Pixel test device'
  });
  assert.equal(registered.status, 200, JSON.stringify(registered.body));
  const supportSummary = await call('getPlatformShopSupportSummary', support.idToken, { shopId });
  assert.equal(supportSummary.status, 200, JSON.stringify(supportSummary.body));
  assert.equal(supportSummary.body.result.memberCount, 1);
  assert.equal(supportSummary.body.result.activeMemberCount, 1);
  assert.equal(Object.hasOwn(supportSummary.body.result, 'plan'), false);
  for (const forbidden of ['members', 'ownerUid', 'email', 'uid', 'records', 'customers']) {
    assert.equal(Object.hasOwn(supportSummary.body.result, forbidden), false);
  }
  const billingSummary = await call('getPlatformShopSupportSummary', billing.idToken, { shopId });
  assert.equal(billingSummary.status, 200, JSON.stringify(billingSummary.body));
  assert.equal(billingSummary.body.result.memberCount, 1);
  assert.equal(billingSummary.body.result.plan, 'trial');
  assert.equal(billingSummary.body.result.deviceLimit, 5);
  for (const forbidden of ['members', 'ownerUid', 'email', 'uid', 'records', 'customers', 'deviceKey']) {
    assert.equal(Object.hasOwn(billingSummary.body.result, forbidden), false);
  }
  const ownerSummary = await call('getPlatformShopSupportSummary', platformOwner.idToken, { shopId });
  assert.equal(ownerSummary.status, 200, JSON.stringify(ownerSummary.body));
  assert.equal(ownerSummary.body.result.plan, 'trial');
  const outsiderSummary = await call('getPlatformShopSupportSummary', (await createVerifiedUser('platform-summary-outsider')).idToken, { shopId });
  assert.notEqual(outsiderSummary.status, 200);
  const deniedBilling = await call('listPlatformShopDevices', billing.idToken, { shopId });
  assert.notEqual(deniedBilling.status, 200);
  const deniedSupport = await call('listPlatformShopDevices', support.idToken, { shopId });
  assert.notEqual(deniedSupport.status, 200);
  const listed = await call('listPlatformShopDevices', platformOwner.idToken, { shopId });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.result.activeCount, 1);
  assert.equal(Object.hasOwn(listed.body.result.devices[0], 'deviceKey'), false);
  assert.equal(Object.hasOwn(listed.body.result.devices[0], 'uid'), false);
  const revoked = await call('setPlatformShopDeviceStatus', platformOwner.idToken, {
    shopId, slotId: registered.body.result.slotId, action: 'revoke', reason: 'security support request'
  });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  const afterRevoke = await call('listPlatformShopDevices', platformOwner.idToken, { shopId });
  assert.equal(afterRevoke.status, 200, JSON.stringify(afterRevoke.body));
  assert.equal(afterRevoke.body.result.activeCount, 0);
  assert.equal(afterRevoke.body.result.devices[0].status, 'revoked');
  const restored = await call('setPlatformShopDeviceStatus', platformOwner.idToken, {
    shopId, slotId: registered.body.result.slotId, action: 'restore', reason: 'owner approved restore'
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  const afterRestore = await call('listPlatformShopDevices', platformOwner.idToken, { shopId });
  assert.equal(afterRestore.body.result.activeCount, 1);
});
test('market insights participation is opt-in and controlled only by the shop owner', async () => {
  const owner = await createVerifiedUser('market-owner');
  const staff = await createVerifiedUser('market-staff');
  const created = await call('createShop', owner.idToken, { name: 'Market Consent Test Shop' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const shopId = created.body.result.shopId;

  const enabled = await call('setMarketInsightsParticipation', owner.idToken, {
    shopId, enabled: true, consentVersion: 'market-insights-v1'
  });
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  assert.equal(enabled.body.result.enabled, true);
  assert.equal(enabled.body.result.consentVersion, 'market-insights-v1');

  const invalidVersion = await call('setMarketInsightsParticipation', owner.idToken, {
    shopId, enabled: true, consentVersion: 'latest'
  });
  assert.notEqual(invalidVersion.status, 200, 'consent must reference a recognized version');

  const invite = await call('createInvite', owner.idToken, {
    shopId, email: staff.email, permissions: { 'records.read_all': true }
  });
  assert.equal(invite.status, 200, JSON.stringify(invite.body));
  const accepted = await call('acceptInvite', staff.idToken, {
    shopId, inviteId: invite.body.result.inviteId
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));

  const staffCannotChangeConsent = await call('setMarketInsightsParticipation', staff.idToken, {
    shopId, enabled: false
  });
  assert.notEqual(staffCannotChangeConsent.status, 200, 'ordinary members must not change shop-level consent');

  const disabled = await call('setMarketInsightsParticipation', owner.idToken, {
    shopId, enabled: false
  });
  assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
  assert.equal(disabled.body.result.enabled, false);
});

test('market aggregates require five opted-in shops and are removed after opt-out', async () => {
  const shops = [];
  for (let i = 0; i < 5; i++) {
    const owner = await createVerifiedUser(`market-aggregate-owner-${i}`);
    const created = await call('createShop', owner.idToken, { name: `Market Aggregate Shop ${i}` });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const shopId = created.body.result.shopId;
    // Record exists before consent: opt-in must backfill historical eligible records.
    const saved = await call('saveFinancialRecord', owner.idToken, {
      shopId, recordId: `tx-market-${i}`, recordType: 'transaction',
      operationId: `market-operation-${i}-001`,
      payload: {
        id: `tx-market-${i}`, kind: 'sale', direction: 'sale',
        date: '2027-01-12', total: 250000000, paidAmount: 250000000
      }
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const consent = await call('setMarketInsightsParticipation', owner.idToken, {
      shopId, enabled: true, consentVersion: 'market-insights-v1'
    });
    assert.equal(consent.status, 200, JSON.stringify(consent.body));
    assert.equal(consent.body.result.backfillComplete, true);
    // Re-running opt-in/backfill must not double-count the same record.
    const repeatedConsent = await call('setMarketInsightsParticipation', owner.idToken, {
      shopId, enabled: true, consentVersion: 'market-insights-v1'
    });
    assert.equal(repeatedConsent.status, 200, JSON.stringify(repeatedConsent.body));
    assert.equal(repeatedConsent.body.result.backfillComplete, true);
    shops.push({ owner, shopId });
  }

  // Editing a contributed transaction must replace its previous amount exactly once.
  const revised = await call('saveFinancialRecord', shops[0].owner.idToken, {
    shopId: shops[0].shopId, recordId: 'tx-market-0', recordType: 'transaction',
    operationId: 'market-operation-update-001', expectedRevision: 1,
    payload: {
      id: 'tx-market-0', kind: 'sale', direction: 'sale',
      date: '2027-01-12', total: 400000000, paidAmount: 400000000
    }
  });
  assert.equal(revised.status, 200, JSON.stringify(revised.body));
  assert.equal(revised.body.result.revision, 2);

  const visible = await call('getMarketInsights', shops[0].owner.idToken, {
    shopId: shops[0].shopId, period: '2027-01'
  });
  assert.equal(visible.status, 200, JSON.stringify(visible.body));
  assert.equal(visible.body.result.results.length, 1);
  assert.equal(visible.body.result.results[0].kind, 'sale');
  assert.equal(visible.body.result.results[0].direction, 'sale');
  assert.equal(visible.body.result.results[0].transactionCountBand, 'کمتر از ۱۰');
  assert.equal(Object.hasOwn(visible.body.result.results[0], 'distinctShopCount'), false);

  // A transaction tombstone must remove that shop's contribution from the aggregate.
  const deleted = await call('saveFinancialRecord', shops[4].owner.idToken, {
    shopId: shops[4].shopId, recordId: 'tx-tombstone-market-4', recordType: 'tombstone',
    operationId: 'market-operation-delete-001',
    payload: {
      targetRecordId: 'tx-market-4', targetType: 'transaction',
      deletedAt: '2027-01-15T10:00:00.000Z',
      before: { id: 'tx-market-4', kind: 'sale', direction: 'sale', date: '2027-01-12', total: 250000000 }
    }
  });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  const suppressedAfterDelete = await call('getMarketInsights', shops[0].owner.idToken, {
    shopId: shops[0].shopId, period: '2027-01'
  });
  assert.equal(suppressedAfterDelete.status, 200, JSON.stringify(suppressedAfterDelete.body));
  assert.equal(suppressedAfterDelete.body.result.results.length, 0,
    'deleting one shop transaction must lower distinct contributors below the privacy threshold');

  const optedOut = await call('setMarketInsightsParticipation', shops[4].owner.idToken, {
    shopId: shops[4].shopId, enabled: false
  });
  assert.equal(optedOut.status, 200, JSON.stringify(optedOut.body));
  assert.equal(optedOut.body.result.cleanupComplete, true);

  const suppressed = await call('getMarketInsights', shops[0].owner.idToken, {
    shopId: shops[0].shopId, period: '2027-01'
  });
  assert.equal(suppressed.status, 200, JSON.stringify(suppressed.body));
  assert.equal(suppressed.body.result.results.length, 0, 'four remaining shops must not meet the privacy threshold');
});


test('shop audit history supports secure filters and cursor pagination', async () => {
  const owner = await createVerifiedUser('audit-pagination-owner');
  const created = await call('createShop', owner.idToken, { name: 'Audit Pagination Test Shop' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const shopId = created.body.result.shopId;

  const first = await call('loadShopAudit', owner.idToken, { shopId, pageSize: 1 });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.result.events.length, 1);
  assert.equal(first.body.result.hasMore, true);
  assert.ok(first.body.result.nextAfter);

  const second = await call('loadShopAudit', owner.idToken, {
    shopId, pageSize: 1, afterId: first.body.result.nextAfter
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.result.events.length, 1);
  assert.notEqual(second.body.result.events[0].id, first.body.result.events[0].id);
  assert.equal(typeof second.body.result.hasMore, 'boolean');
  if (second.body.result.hasMore) assert.ok(second.body.result.nextAfter);

  const filtered = await call('loadShopAudit', owner.idToken, {
    shopId, pageSize: 20, filters: { operation: 'shop_created' }
  });
  assert.equal(filtered.status, 200, JSON.stringify(filtered.body));
  assert.equal(filtered.body.result.events.length, 1);
  assert.equal(filtered.body.result.events[0].operation, 'shop_created');

  const dateFiltered = await call('loadShopAudit', owner.idToken, {
    shopId, pageSize: 20,
    filters: { fromMs: Date.now() - 60000, toMs: Date.now() + 60000 }
  });
  assert.equal(dateFiltered.status, 200, JSON.stringify(dateFiltered.body));
  assert.ok(dateFiltered.body.result.events.length >= 1);

  const conflictingFilters = await call('loadShopAudit', owner.idToken, {
    shopId, filters: { operation: 'shop_created', actorEmail: owner.email }
  });
  assert.notEqual(conflictingFilters.status, 200, 'multiple categorical filters must be rejected instead of requiring an unprovisioned composite index');

  const invalidCursor = await call('loadShopAudit', owner.idToken, {
    shopId, afterId: 'missing-audit-cursor'
  });
  assert.notEqual(invalidCursor.status, 200, 'unknown audit cursors must be rejected');
});

test('shop device listing is permission-checked and reflects revocation', async () => {
  const owner = await createVerifiedUser('device-list-owner');
  const outsider = await createVerifiedUser('device-list-outsider');
  const created = await call('createShop', owner.idToken, { name: 'Device Management Test Shop' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const shopId = created.body.result.shopId;

  const registered = await call('registerDevice', owner.idToken, {
    shopId, deviceKey: 'device-key-test-1234567890', appVersion: 'test-1.0'
  });
  assert.equal(registered.status, 200, JSON.stringify(registered.body));
  assert.equal(registered.body.result.alreadyRegistered, false);

  const listed = await call('listShopDevices', owner.idToken, { shopId });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.result.activeCount, 1);
  assert.equal(listed.body.result.deviceLimit, 5);
  assert.equal(listed.body.result.devices.length, 1);
  assert.equal(listed.body.result.devices[0].slotId, registered.body.result.slotId);
  assert.equal(listed.body.result.devices[0].status, 'active');
  assert.equal(listed.body.result.devices[0].deviceName, 'دستگاه اندرویدی');
  assert.equal(Object.hasOwn(listed.body.result.devices[0], 'deviceKey'), false);
  assert.equal(Object.hasOwn(listed.body.result.devices[0], 'uid'), false);

  const outsiderDenied = await call('listShopDevices', outsider.idToken, { shopId });
  assert.notEqual(outsiderDenied.status, 200, 'non-members must not list shop devices');

  const revoked = await call('revokeDevice', owner.idToken, {
    shopId, slotId: registered.body.result.slotId
  });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));

  const afterRevoke = await call('listShopDevices', owner.idToken, { shopId });
  assert.equal(afterRevoke.status, 200, JSON.stringify(afterRevoke.body));
  assert.equal(afterRevoke.body.result.activeCount, 0);
  assert.equal(afterRevoke.body.result.devices[0].status, 'revoked');

  const revokedDeviceWrite = await call('saveFinancialRecord', owner.idToken, {
    shopId, recordId: 'revoked-device-write-001', recordType: 'journal',
    operationId: 'revoked-device-op-001',
    payload: {
      currency: 'IRR_TOMAN', debit: 100, credit: 100,
      lines: [
        { accountCode: 'CASH', debit: 100, credit: 0 },
        { accountCode: 'GOLD_SALES', debit: 0, credit: 100 }
      ]
    }
  });
  assert.notEqual(revokedDeviceWrite.status, 200,
    'a device whose slot was revoked must not write financial records');

  const revokedDeviceRead = await call('loadShopRecords', owner.idToken, {
    shopId, pageSize: 50
  });
  assert.notEqual(revokedDeviceRead.status, 200,
    'a device whose slot was revoked must not read financial records');

  const restored = await call('restoreDevice', owner.idToken, {
    shopId, slotId: registered.body.result.slotId
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  const restoredRead = await call('loadShopRecords', owner.idToken, { shopId, pageSize: 50 });
  assert.equal(restoredRead.status, 200, JSON.stringify(restoredRead.body));
});
