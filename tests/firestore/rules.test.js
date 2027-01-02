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
    await setDoc(doc(db, 'shops', shopId, 'records', 'sale-1'), {
      shopId, type: 'transaction', createdBy: 'owner', updatedBy: 'owner',
      revision: 1, operationId: 'seed-op', lastAuditId: 'seed-audit',
      data: { id: 1, kind: 'sale', total: 1250000 },
    });
    await setDoc(doc(db, 'shops', shopId, 'deviceSlots', 'slot-1'), {
      uid: 'owner', deviceKey: 'secret-device-key-123456789', status: 'active',
    });
    await setDoc(doc(db, 'shops', shopId, 'auditLogs', 'audit-1'), {
      shopId, actorUid: 'owner', actorEmail: 'owner@example.test',
      entityId: 'sale-1', revision: 1, operation: 'create',
      before: null, after: { total: 1250000 }, createdAt: new Date(),
    });
    await setDoc(doc(db, 'shops', shopId, 'operationReceipts', 'receipt-1'), {
      shopId, actorUid: 'owner', operationId: 'receipt-1',
      entityId: 'sale-1', revision: 1, operation: 'create',
    });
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
    owner: { 'members.invite': true, 'members.update_permissions': true, 'audit.read': true, 'devices.read': true, 'records.read_all': true, 'records.create': true, 'records.update': true, 'accounting.post': true },
    workerA: { 'records.read_all': true, 'records.create': true, 'records.update': true, 'accounting.post': true },
  });
  await seedShop('shop-b', { otherOwner: { 'records.read_all': true } });
});

test('active members cannot directly read financial records; callable enforces device identity', async () => {
  const ownerDb = signedIn('owner');
  const memberDb = signedIn('workerA');
  await assertFails(getDoc(doc(ownerDb, 'shops', 'shop-a', 'records', 'sale-1')));
  await assertFails(getDocs(collection(memberDb, 'shops', 'shop-a', 'records')));
});

test('clients cannot directly create, update or delete financial records', async () => {
  const db = signedIn('owner');
  const ref = doc(db, 'shops', 'shop-a', 'records', 'sale-2');
  await assertFails(setDoc(ref, {
    shopId: 'shop-a', type: 'transaction', createdBy: 'owner', updatedBy: 'owner',
    revision: 1, operationId: 'new-op', lastAuditId: 'new-audit',
    data: { id: 2, kind: 'sale', total: 1000 },
  }));
  await assertFails(updateDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1'), {
    'data.total': 999999,
  }));
  await assertFails(deleteDoc(doc(db, 'shops', 'shop-a', 'records', 'sale-1')));
});

test('device slot documents and device keys are never readable by clients', async () => {
  const db = signedIn('owner');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'deviceSlots', 'slot-1')));
  await assertFails(getDocs(collection(db, 'shops', 'shop-a', 'deviceSlots')));
});

test('audit history and operation receipts are not directly readable, even by audit readers', async () => {
  const db = signedIn('owner');
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'auditLogs', 'audit-1')));
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'operationReceipts', 'receipt-1')));
});

test('clients cannot forge audit records or operation receipts', async () => {
  const db = signedIn('owner');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'auditLogs', 'fake'), {
    shopId: 'shop-a', actorUid: 'owner', actorEmail: 'owner@example.test',
    entityId: 'sale-1', revision: 2, operation: 'update',
  }));
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'operationReceipts', 'fake'), {
    shopId: 'shop-a', actorUid: 'owner', operationId: 'fake',
    entityId: 'sale-1', revision: 2, operation: 'update',
  }));
});

test('active members can read their shop metadata but cannot read another tenant', async () => {
  const db = signedIn('workerA');
  await assertSucceeds(getDoc(doc(db, 'shops', 'shop-a')));
  await assertFails(getDoc(doc(db, 'shops', 'shop-b')));
});

test('membership, invitation and device registration mutations remain server-only', async () => {
  const db = signedIn('owner');
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'members', 'new-user'), {
    uid: 'new-user', status: 'active', role: 'member', permissions: {},
  }));
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'invites', 'new-invite'), {
    email: 'new@example.test', status: 'pending', permissions: {},
  }));
  await assertFails(setDoc(doc(db, 'shops', 'shop-a', 'deviceSlots', 'slot-2'), {
    uid: 'owner', deviceKey: 'attacker-controlled-device-key', status: 'active',
  }));
});

test('market intelligence aggregates and private contribution ledgers are server-only', async () => {
  const db = signedIn('owner');
  await assertFails(getDoc(doc(db, 'marketInsightBuckets', '2027-01-sale')));
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'marketInsightsContributions', 'private')));
  await assertFails(getDoc(doc(db, 'shops', 'shop-a', 'marketInsightsBuckets', 'private')));
});
