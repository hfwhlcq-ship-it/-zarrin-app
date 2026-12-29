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
  doc,
  getDoc,
  setDoc,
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
    owner: { 'members.invite': true, 'members.update_permissions': true },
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
    shopId: 'shop-a', auditId, actorUid: 'workerA', entityId: recordId,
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
    shopId: 'shop-b', auditId, actorUid: 'workerA', entityId: recordId,
    revision: 1, operationId, operation: 'create', before: null, after: record,
  });
  batch.set(doc(db, 'shops', 'shop-b', 'operationReceipts', operationId), {
    shopId: 'shop-b', operationId, actorUid: 'workerA', entityId: recordId,
    revision: 1, operation: 'create',
  });
  await assertFails(batch.commit());
});
