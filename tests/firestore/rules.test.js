const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');
const {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
} = require('firebase/firestore');

const projectId = 'demo-zarrin-rules';
const rules = fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8');
let env;

test.before(async () => {
  env = await initializeTestEnvironment({ projectId, firestore: { rules } });
});

test.after(async () => {
  if (env) await env.cleanup();
});

async function seedShop(shopId, members) {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'shops', shopId), {
      ownerUid: 'owner',
      status: 'active',
      name: shopId,
      subscription: { plan: 'annual', status: 'active', expiresAt: new Date(Date.now() + 86400000), deviceLimit: 5 },
    });
    for (const [uid, permissions] of Object.entries(members)) {
      await setDoc(doc(db, 'shops', shopId, 'members', uid), {
        uid,
        role: uid === 'owner' ? 'owner' : 'member',
        status: 'active',
        permissions,
      });
    }
  });
}

function signedIn(uid, email = uid + '@example.test') {
  return env.authenticatedContext(uid, {
    email,
    email_verified: true,
  }).firestore();
}

test.beforeEach(async () => {
  await env.clearFirestore();
  await seedShop('shop-a', {
    owner: { 'members.invite': true, 'members.update_permissions': true, 'audit.read': true },
    workerA: {},
    workerB: {},
  });
  await seedShop('shop-b', { otherOwner: {} });
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'records', 'sale-1'), {
      shopId: 'shop-a',
      createdBy: 'workerB',
      updatedBy: 'workerB',
      revision: 1,
      lastAuditId: 'audit-seed-1',
      operationId: 'seed-operation-1',
      type: 'sale',
      createdAt: '2026-12-29T10:00:00Z',
      kind: 'sale',
      total: 1250000,
    });
  });
});

test('active members read shared records created by another member', async () => {
  const db = signedIn('workerA');
  await assertSucceeds(getDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
});

test('members cannot read another shop', async () => {
  const db = signedIn('workerA');
  await assertFails(getDoc(doc(db, 'shops', 'shop-b')));
});

test('anonymous users cannot read shop records', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
});

test('ordinary member can create a shared record with a matching audit event', async () => {
  const db = signedIn('workerA');
  const recordId = 'sale-new';
  const auditId = 'audit-sale-new';
  const operationId = 'op-workerA-001';
  const record = {
    shopId: 'shop-a',
    createdBy: 'workerA',
    updatedBy: 'workerA',
    revision: 1,
    lastAuditId: auditId,
    operationId,
    type: 'sale',
    kind: 'sale',
    total: 2750000,
  };
  const audit = {
    shopId: 'shop-a',
    auditId,
    actorUid: 'workerA',
    actorEmail: 'workerA@example.test',
    entityId: recordId,
    revision: 1,
    operationId,
    operation: 'create',
    before: null,
    after: record,
  };
  const receipt = {
    shopId: 'shop-a', operationId, actorUid: 'workerA',
    entityId: recordId, revision: 1, operation: 'create',
  };
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', 'shop-a', 'records', recordId), record);
  batch.set(doc(db, 'shops', 'shop-a', 'auditLogs', auditId), audit);
  batch.set(doc(db, 'shops', 'shop-a', 'operationReceipts', operationId), receipt);
  await assertSucceeds(batch.commit());
});

test('explicitly disabled create permission blocks record creation', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'members', 'workerA'), {
      uid: 'workerA',
      role: 'member',
      status: 'active',
      permissions: { 'records.create': false },
    });
  });
  const db = signedIn('workerA');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'records', 'blocked-sale'), {
    shopId: 'shop-a',
    createdBy: 'workerA',
    updatedBy: 'workerA',
    revision: 1,
    lastAuditId: 'audit-blocked',
    operationId: 'blocked-operation',
    kind: 'sale',
    total: 100,
  }));
});

test('inviter cannot directly create an uninvited active member', async () => {
  const db = signedIn('owner');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'members', 'new-user'), {
    uid: 'new-user',
    role: 'member',
    status: 'active',
    permissions: { 'records.read_all': true },
  }));
});

test('member cannot change their own permission map', async () => {
  const db = signedIn('workerA');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'members', 'workerA'), {
    uid: 'workerA',
    role: 'member',
    status: 'active',
    permissions: { 'records.read_all': true, 'records.create': false },
  }));
});

test('suspended members cannot read shared records', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'members', 'workerA'), {
      uid: 'workerA',
      role: 'member',
      status: 'suspended',
      permissions: {},
    });
  });
  const db = signedIn('workerA');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
});

test('record creation without a matching audit event is rejected', async () => {
  const db = signedIn('workerA');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'records', 'unaudited-sale'), {
    shopId: 'shop-a',
    createdBy: 'workerA',
    updatedBy: 'workerA',
    revision: 1,
    lastAuditId: 'missing-audit',
    operationId: 'unaudited-operation',
    type: 'sale',
    kind: 'sale',
    total: 700000,
  }));
});


test('authorized shop admin cannot mutate member permissions directly without audited server operation', async () => {
  const db = signedIn('owner');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'members', 'workerA'), {
    uid: 'workerA',
    role: 'member',
    status: 'active',
    permissions: { 'records.read_all': true, 'records.create': false },
  }));
});

test('device slot cannot be self-registered by a client even with register permission', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'members', 'workerA'), {
      uid: 'workerA',
      role: 'member',
      status: 'active',
      permissions: { 'devices.register': true },
    });
  });
  const db = signedIn('workerA');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'deviceSlots', 'slot-1'), {
    uid: 'workerA',
    deviceKey: 'device-key-1',
    status: 'active',
  }));
});


test('record create without idempotency receipt is rejected', async () => {
  const db = signedIn('workerA');
  const recordId = 'sale-no-receipt';
  const auditId = 'audit-no-receipt';
  const operationId = 'op-no-receipt';
  const record = {
    shopId: 'shop-a', type: 'sale', createdBy: 'workerA', updatedBy: 'workerA',
    revision: 1, lastAuditId: auditId, operationId, total: 1000,
  };
  const audit = {
    shopId: 'shop-a', auditId, actorUid: 'workerA', actorEmail: 'workerA@example.test', entityId: recordId,
    revision: 1, operationId, operation: 'create', before: null, after: record,
  };
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', 'shop-a', 'records', recordId), record);
  batch.set(doc(db, 'shops', 'shop-a', 'auditLogs', auditId), audit);
  await assertFails(batch.commit());
});

test('audit event cannot be created without its matching record revision', async () => {
  const db = signedIn('workerA');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'auditLogs', 'forged-audit'), {
    shopId: 'shop-a', auditId: 'forged-audit', actorUid: 'workerA',
    actorEmail: 'workerA@example.test',
    entityId: 'sale-1', revision: 2, operationId: 'forged-op',
    operation: 'update', before: { total: 1250000 }, after: { total: 999999999 },
  }));
});

test('client cannot create or accept an invitation directly', async () => {
  const db = signedIn('owner');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'invites', 'new-invite'), {
    email: 'new@example.test', status: 'pending', permissions: {},
  }));
});

test('client cannot create a shop or bootstrap owner membership directly', async () => {
  const db = signedIn('new-owner');
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', 'new-shop'), { ownerUid: 'new-owner', status: 'active' });
  batch.set(doc(db, 'shops', 'new-shop', 'members', 'new-owner'), {
    uid: 'new-owner', role: 'owner', status: 'active', permissions: {},
  });
  await assertFails(batch.commit());
});

test('member without update permission cannot change a record', async () => {
  const db = signedIn('workerA');
  const before = (await getDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1'))).data();
  const after = { ...before, total: 2000000, updatedBy: 'workerA', revision: 2,
    operationId: 'op-denied-update', lastAuditId: 'audit-denied-update' };
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', 'shop-a', 'records', 'sale-1'), after);
  batch.set(doc(db, 'shops', 'shop-a', 'auditLogs', 'audit-denied-update'), {
    shopId: 'shop-a', auditId: 'audit-denied-update', actorUid: 'workerA',
    actorEmail: 'workerA@example.test',
    entityId: 'sale-1', revision: 2, operationId: 'op-denied-update',
    operation: 'update', before, after,
  });
  batch.set(doc(db, 'shops', 'shop-a', 'operationReceipts', 'op-denied-update'), {
    shopId: 'shop-a', operationId: 'op-denied-update', actorUid: 'workerA',
    entityId: 'sale-1', revision: 2, operation: 'update',
  });
  await assertFails(batch.commit());
});

test('cross-tenant record creation is rejected even with matching audit and receipt', async () => {
  const db = signedIn('workerA');
  const recordId = 'foreign-record', auditId = 'foreign-audit', operationId = 'foreign-op';
  const record = { shopId: 'shop-b', type: 'sale', createdBy: 'workerA', updatedBy: 'workerA',
    revision: 1, lastAuditId: auditId, operationId, total: 1 };
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', 'shop-b', 'records', recordId), record);
  batch.set(doc(db, 'shops', 'shop-b', 'auditLogs', auditId), {
    shopId: 'shop-b', auditId, actorUid: 'workerA', actorEmail: 'workerA@example.test', entityId: recordId,
    revision: 1, operationId, operation: 'create', before: null, after: record,
  });
  batch.set(doc(db, 'shops', 'shop-b', 'operationReceipts', operationId), {
    shopId: 'shop-b', operationId, actorUid: 'workerA',
    entityId: recordId, revision: 1, operation: 'create',
  });
  await assertFails(batch.commit());
});


async function grantPermission(uid, permission) {
  await env.withSecurityRulesDisabled(async (context) => {
    const ref = doc(context.firestore(), 'shops', 'shop-a', 'members', uid);
    const snap = await getDoc(ref);
    const data = snap.data();
    data.permissions = { ...data.permissions, [permission]: true };
    await setDoc(ref, data);
  });
}

function auditedMutationBatch(db, { recordId, before, after, operation, operationId, auditId }) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', 'shop-a', 'records', recordId), after);
  batch.set(doc(db, 'shops', 'shop-a', 'auditLogs', auditId), {
    shopId: 'shop-a', auditId, actorUid: 'workerA', actorEmail: 'workerA@example.test', entityId: recordId,
    revision: after.revision, operationId, operation, before, after,
  });
  batch.set(doc(db, 'shops', 'shop-a', 'operationReceipts', operationId), {
    shopId: 'shop-a', operationId, actorUid: 'workerA',
    entityId: recordId, revision: after.revision, operation,
  });
  return batch;
}

test('authorized update succeeds only with matching immutable audit and receipt', async () => {
  await grantPermission('workerA', 'records.update');
  const db = signedIn('workerA');
  const recordRef = doc(db, 'shops', 'shop-a', 'records', 'sale-1');
  const before = (await getDoc(recordRef)).data();
  const after = { ...before, total: 1500000, updatedBy: 'workerA', revision: 2,
    operationId: 'op-valid-update', lastAuditId: 'audit-valid-update' };
  await assertSucceeds(auditedMutationBatch(db, {
    recordId: 'sale-1', before, after, operation: 'update',
    operationId: 'op-valid-update', auditId: 'audit-valid-update',
  }).commit());
});

test('authorized soft delete and restore each require a new revision and audit receipt', async () => {
  await grantPermission('workerA', 'records.soft_delete');
  await grantPermission('workerA', 'records.restore');
  const db = signedIn('workerA');
  const recordRef = doc(db, 'shops', 'shop-a', 'records', 'sale-1');
  const beforeDelete = (await getDoc(recordRef)).data();
  const deleted = { ...beforeDelete, deletedAt: new Date('2026-12-29T11:00:00Z'),
    deletedBy: 'workerA', updatedBy: 'workerA', revision: 2,
    operationId: 'op-soft-delete', lastAuditId: 'audit-soft-delete' };
  await assertSucceeds(auditedMutationBatch(db, {
    recordId: 'sale-1', before: beforeDelete, after: deleted,
    operation: 'soft_delete', operationId: 'op-soft-delete', auditId: 'audit-soft-delete',
  }).commit());
  const beforeRestore = (await getDoc(recordRef)).data();
  const restored = { ...beforeRestore, deletedAt: null, restoredBy: 'workerA',
    updatedBy: 'workerA', revision: 3, operationId: 'op-restore',
    lastAuditId: 'audit-restore' };
  await assertSucceeds(auditedMutationBatch(db, {
    recordId: 'sale-1', before: beforeRestore, after: restored,
    operation: 'restore', operationId: 'op-restore', auditId: 'audit-restore',
  }).commit());
});

test('same operation ID cannot be replayed as a second accepted record mutation', async () => {
  await grantPermission('workerA', 'records.update');
  const db = signedIn('workerA');
  const recordRef = doc(db, 'shops', 'shop-a', 'records', 'sale-1');
  const before = (await getDoc(recordRef)).data();
  const after = { ...before, total: 1800000, updatedBy: 'workerA', revision: 2,
    operationId: 'op-replay', lastAuditId: 'audit-replay' };
  await assertSucceeds(auditedMutationBatch(db, {
    recordId: 'sale-1', before, after, operation: 'update',
    operationId: 'op-replay', auditId: 'audit-replay',
  }).commit());
  const replay = { ...after, total: 1900000, revision: 3,
    lastAuditId: 'audit-replay-2' };
  const batch = writeBatch(db);
  batch.set(recordRef, replay);
  batch.set(doc(db, 'shops', 'shop-a', 'auditLogs', 'audit-replay-2'), {
    shopId: 'shop-a', auditId: 'audit-replay-2', actorUid: 'workerA',
    actorEmail: 'workerA@example.test',
    entityId: 'sale-1', revision: 3, operationId: 'op-replay',
    operation: 'update', before: after, after: replay,
  });
  await assertFails(batch.commit());
});


test('active member can query shared records in their own shop', async () => {
  const db = signedIn('workerA');
  const snapshot = await assertSucceeds(getDocs(collection(db, 'shops', 'shop-a', 'records')));
  assert.equal(snapshot.size, 1);
});

test('member cannot query records in a shop where they are not a member', async () => {
  const db = signedIn('workerA');
  await assertFails(getDocs(collection(db, 'shops', 'shop-b', 'records')));
});

test('explicitly disabled shared-read permission blocks record reads and queries', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'members', 'workerA'), {
      uid: 'workerA', role: 'member', status: 'active',
      permissions: { 'records.read_all': false },
    });
  });
  const db = signedIn('workerA');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
  await assertFails(getDocs(collection(db, 'shops', 'shop-a', 'records')));
});


test('invitee can read only a pending invitation addressed to their verified email', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'invites', 'encoded-workerA'), {
      email: 'workerA@example.test', status: 'pending', permissions: { 'records.create': true },
    });
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'invites', 'encoded-workerB'), {
      email: 'workerB@example.test', status: 'pending', permissions: { 'records.create': true },
    });
  });
  const workerA = signedIn('workerA');
  await assertSucceeds(getDoc(doc(workerA, 'shops', 'shop-a', 'invites', 'encoded-workerA')));
  await assertFails(getDoc(doc(workerA, 'shops', 'shop-a', 'invites', 'encoded-workerB')));
});


test('members of a suspended shop cannot read its workspace', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a'), {
      ownerUid: 'owner', status: 'suspended', name: 'shop-a'
    });
  });
  const db = signedIn('workerA');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a')));
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
});


test('member cannot read another member profile without members.read', async () => {
  const db = signedIn('workerA');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'members', 'workerB')));
});

test('audit history is private without audit.read permission', async () => {
  const db = signedIn('workerA');
  await assertFails(getDocs(collection(db, 'shops', 'shop-a', 'auditLogs')));
  const ownerDb = signedIn('owner');
  await assertSucceeds(getDocs(collection(ownerDb, 'shops', 'shop-a', 'auditLogs')));
});

test('device slots are not readable without devices.read permission', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'deviceSlots', 'slot-1'), {
      uid: 'owner', deviceKey: 'device-key-owner-123456', status: 'active',
    });
  });
  const db = signedIn('workerA');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'deviceSlots', 'slot-1')));
});

test('client cannot create or modify entitlements', async () => {
  const db = signedIn('owner');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'entitlements', 'current'), {
    status: 'active', deviceLimit: 99,
  }));
});

test('financial records cannot be hard-deleted', async () => {
  const db = signedIn('workerA');
  await assertFails(deleteDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
});

test('user cannot change the email bound to their authenticated identity', async () => {
  const db = signedIn('workerA');
  const userRef = doc(db, 'users', 'workerA');
  await assertSucceeds(setDoc(userRef, {
    uid: 'workerA', email: 'workerA@example.test', displayName: 'Worker A'
  }));
  await assertFails(updateDoc(userRef, { email: 'other@example.test' }));
});


test('audit events are immutable after creation', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'auditLogs', 'seed-audit'), {
      shopId: 'shop-a', auditId: 'seed-audit', actorUid: 'owner', actorEmail: 'owner@example.test',
      entityId: 'sale-1', revision: 1, operationId: 'seed-op',
      operation: 'create', before: null, after: { id: 'sale-1' },
    });
  });
  const db = signedIn('owner');
  const ref = doc(db, 'shops', 'shop-a', 'auditLogs', 'seed-audit');
  await assertFails(updateDoc(ref, { operation: 'update' }));
  await assertFails(deleteDoc(ref));
});

test('idempotency receipts are immutable after creation', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'operationReceipts', 'seed-receipt'), {
      entityId: 'sale-1', revision: 1, operation: 'create',
    });
  });
  const db = signedIn('owner');
  const ref = doc(db, 'shops', 'shop-a', 'operationReceipts', 'seed-receipt');
  await assertFails(updateDoc(ref, { revision: 2 }));
  await assertFails(deleteDoc(ref));
});

test('financial journal records require accounting.post permission', async () => {
  const writeFinancialRecord = async (uid, recordId) => {
    const db = signedIn(uid);
    const auditId = 'audit-' + recordId;
    const operationId = 'op-' + recordId;
    const record = {
      shopId: 'shop-a', createdBy: uid, updatedBy: uid, revision: 1,
      lastAuditId: auditId, operationId, type: 'journal',
      currency: 'IRR_TOMAN', debit: 100, credit: 100,
      lines: [
        { accountCode: 'CASH', debit: 100, credit: 0 },
        { accountCode: 'SALES', debit: 0, credit: 100 },
      ],
    };
    const audit = {
      shopId: 'shop-a', auditId, actorUid: uid, actorEmail: uid + '@example.test', entityId: recordId,
      revision: 1, operationId, operation: 'create', before: null, after: record,
    };
    const receipt = {
      shopId: 'shop-a', operationId, actorUid: uid,
      entityId: recordId, revision: 1, operation: 'create',
    };
    const batch = writeBatch(db);
    batch.set(doc(db, 'shops', 'shop-a', 'records', recordId), record);
    batch.set(doc(db, 'shops', 'shop-a', 'auditLogs', auditId), audit);
    batch.set(doc(db, 'shops', 'shop-a', 'operationReceipts', operationId), receipt);
    return batch.commit();
  };
  await assertFails(writeFinancialRecord('workerA', 'journal-worker'));
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'shops', 'shop-a', 'members', 'workerA'), {
      uid: 'workerA', role: 'member', status: 'active',
      permissions: { 'records.create': true, 'accounting.post': true },
    });
  });
  await assertSucceeds(writeFinancialRecord('workerA', 'journal-authorized'));
});


test('expired subscription blocks direct Firestore reads and writes', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'shops', 'shop-a'), {
      'subscription.expiresAt': new Date(Date.now() - 1000),
    });
  });
  const db = signedIn('workerA');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
  await assertFails(getDocs(collection(db, 'shops', 'shop-a', 'records')));
});

test('suspended subscription blocks direct Firestore reads', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'shops', 'shop-a'), {
      'subscription.status': 'suspended',
    });
  });
  const db = signedIn('workerA');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
});
