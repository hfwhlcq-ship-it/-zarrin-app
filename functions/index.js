'use strict';

const crypto = require('node:crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const marketInsights = require('./market-insights');

initializeApp();
const db = getFirestore();

const OWNER_PERMISSIONS = Object.freeze({
  'records.read_all': true, 'records.create': true, 'records.update': true,
  'records.soft_delete': true, 'records.restore': true, 'records.void': true,
  'members.read': true, 'members.invite': true, 'members.update_permissions': true,
  'members.update_role': true, 'members.suspend': true,
  'devices.read': true, 'devices.register': true, 'devices.heartbeat': true, 'devices.revoke': true,
  'audit.read': true, 'subscription.read': true, 'shop.update': true,
  'cash.create': true, 'cash.update': true, 'expenses.create': true, 'expenses.update': true,
  'accounting.post': true, 'reports.export': true
});
const KNOWN_PERMISSIONS = new Set(Object.keys(OWNER_PERMISSIONS));
const DEVICE_SLOTS = ['slot-1', 'slot-2', 'slot-3', 'slot-4', 'slot-5'];

function fail(code, message) { throw new HttpsError(code, message); }
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}
const COMMERCIAL_PLANS = Object.freeze({
  trial: { days: 14, deviceLimit: 5 },
  monthly: { days: 30, deviceLimit: 5 },
  quarterly: { days: 90, deviceLimit: 5 },
  semiannual: { days: 180, deviceLimit: 5 },
  annual: { days: 365, deviceLimit: 5 },
  lifetime: { days: null, deviceLimit: 5 }
});

function assertShopEntitlement(shop) {
  const entitlement = shop?.subscription;
  if (!entitlement || entitlement.status !== 'active') {
    fail('failed-precondition', 'اشتراک این فروشگاه فعال نیست؛ برای تمدید با پشتیبانی تماس بگیرید.');
  }
  if (entitlement.plan === 'lifetime') {
    if (entitlement.expiresAt !== null) fail('failed-precondition', 'اعتبار اشتراک دائمی نامعتبر است.');
  } else if (!(entitlement.expiresAt instanceof Timestamp)) {
    fail('failed-precondition', 'تاریخ پایان اشتراک معتبر نیست.');
  } else if (entitlement.expiresAt.toMillis() <= Date.now()) {
    fail('failed-precondition', 'اشتراک این فروشگاه منقضی شده است.');
  }
  if (!Number.isSafeInteger(entitlement.deviceLimit) || entitlement.deviceLimit < 1 || entitlement.deviceLimit > DEVICE_SLOTS.length) {
    fail('failed-precondition', 'محدودیت دستگاه اشتراک معتبر نیست.');
  }
  return entitlement;
}

function validateMarketInsightsConsent(enabled, consentVersion) {
  if (typeof enabled !== 'boolean') fail('invalid-argument', 'وضعیت مشارکت باید روشن یا خاموش باشد.');
  if (enabled && (typeof consentVersion !== 'string' || !/^market-insights-v[1-9][0-9]{0,2}$/.test(consentVersion))) {
    fail('invalid-argument', 'نسخه رضایت‌نامه معتبر نیست.');
  }
  if (!enabled && consentVersion !== undefined &&
      (typeof consentVersion !== 'string' || !/^market-insights-v[1-9][0-9]{0,2}$/.test(consentVersion))) {
    fail('invalid-argument', 'نسخه رضایت‌نامه معتبر نیست.');
  }
  return { enabled, consentVersion: enabled ? consentVersion : (consentVersion || null) };
}

function requireAuth(request) {
  if (!request.auth) fail('unauthenticated', 'ورود به حساب کاربری لازم است.');
  if (request.auth.token.email_verified !== true || typeof request.auth.token.email !== 'string') {
    fail('permission-denied', 'ایمیل حساب باید تأیید شده باشد.');
  }
  return { uid: request.auth.uid, email: request.auth.token.email.trim().toLowerCase() };
}
function validatePermissions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('invalid-argument', 'ساختار مجوزها معتبر نیست.');
  }
  const out = {};
  for (const [key, enabled] of Object.entries(value)) {
    if (!KNOWN_PERMISSIONS.has(key) || typeof enabled !== 'boolean') {
      fail('invalid-argument', 'مجوز ناشناخته یا مقدار نامعتبر است.');
    }
    out[key] = enabled;
  }
  // Shared read/create are on by default for ordinary members unless explicitly disabled.
  if (!Object.hasOwn(out, 'records.read_all')) out['records.read_all'] = true;
  if (!Object.hasOwn(out, 'records.create')) out['records.create'] = true;
  return out;
}
function canGrantPermissions(actorPermissions, requestedPermissions) {
  return Object.entries(requestedPermissions).every(([permission, enabled]) =>
    enabled !== true || actorPermissions?.[permission] === true
  );
}

function auditRef(shopId) {
  return db.collection(`shops/${shopId}/auditLogs`).doc(crypto.randomUUID());
}
function auditData({ shopId, actorUid, actorEmail, entityId, operation, before, after, operationId }) {
  return {
    shopId, actorUid, actorEmail: cleanText(actorEmail, 254), entityId, operation,
    operationId: operationId || crypto.randomUUID(),
    revision: Number(after?.revision || 1),
    before: before ?? null,
    after: after ?? null,
    createdAt: FieldValue.serverTimestamp()
  };
}

exports.createShop = onCall(async (request) => {
  const actor = requireAuth(request);
  const name = cleanText(request.data?.name, 120);
  if (name.length < 2) fail('invalid-argument', 'نام فروشگاه معتبر نیست.');
  const shopRef = db.collection('shops').doc();
  const memberRef = shopRef.collection('members').doc(actor.uid);
  const now = FieldValue.serverTimestamp();
  const shopAudit = auditRef(shopRef.id);
  const memberAudit = auditRef(shopRef.id);
  const shopOperationId = crypto.randomUUID();
  const memberOperationId = crypto.randomUUID();
  const shopRecord = {
    ownerUid: actor.uid, name, status: 'active',
    subscription: { plan: 'trial', status: 'active', startedAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() + COMMERCIAL_PLANS.trial.days * 86400000), deviceLimit: COMMERCIAL_PLANS.trial.deviceLimit, revision: 1 },
    createdAt: now, updatedAt: now, schemaVersion: 1,
    marketInsights: { enabled: false, consentVersion: null, updatedAt: null, updatedBy: null },
    revision: 1, operationId: shopOperationId, lastAuditId: shopAudit.id
  };
  const ownerMember = {
    uid: actor.uid, email: actor.email, role: 'owner', status: 'active',
    permissions: { ...OWNER_PERMISSIONS },
    createdAt: now, updatedAt: now, createdBy: actor.uid,
    revision: 1, operationId: memberOperationId, lastAuditId: memberAudit.id
  };
  await db.runTransaction(async tx => {
    tx.create(shopRef, shopRecord);
    tx.create(memberRef, ownerMember);
    tx.create(shopRef.collection('membersByEmail').doc(Buffer.from(actor.email, 'utf8').toString('base64url')), {
      uid: actor.uid, email: actor.email
    });
    tx.create(shopAudit, auditData({
      shopId: shopRef.id, actorUid: actor.uid, actorEmail: actor.email, entityId: shopRef.id,
      operation: 'shop_created', before: null, after: shopRecord,
      operationId: shopOperationId
    }));
    tx.create(memberAudit, auditData({
      shopId: shopRef.id, actorUid: actor.uid, actorEmail: actor.email, entityId: actor.uid,
      operation: 'member_joined', before: null, after: ownerMember,
      operationId: memberOperationId
    }));
  });
  return { shopId: shopRef.id };
});


exports.updateShop = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const change = request.data?.change;
  if (!shopId || !change || typeof change !== 'object' || Array.isArray(change)) {
    fail('invalid-argument', 'اطلاعات ویرایش فروشگاه معتبر نیست.');
  }
  const allowed = new Set(['name', 'address', 'phone', 'settings']);
  if (Object.keys(change).length === 0 || Object.keys(change).some(key => !allowed.has(key))) {
    fail('invalid-argument', 'فیلد غیرمجاز برای ویرایش فروشگاه ارسال شده است.');
  }
  if (change.name !== undefined && cleanText(change.name, 120).length < 2) {
    fail('invalid-argument', 'نام فروشگاه معتبر نیست.');
  }
  if (change.address !== undefined && typeof change.address !== 'string') {
    fail('invalid-argument', 'نشانی فروشگاه معتبر نیست.');
  }
  if (change.phone !== undefined && typeof change.phone !== 'string') {
    fail('invalid-argument', 'شماره تماس فروشگاه معتبر نیست.');
  }
  if (change.settings !== undefined && (!change.settings || typeof change.settings !== 'object' || Array.isArray(change.settings))) {
    fail('invalid-argument', 'تنظیمات فروشگاه معتبر نیست.');
  }
  const safeChange = { ...change };
  if (safeChange.name !== undefined) safeChange.name = cleanText(safeChange.name, 120);
  if (safeChange.address !== undefined) safeChange.address = cleanText(safeChange.address, 500);
  if (safeChange.phone !== undefined) safeChange.phone = cleanText(safeChange.phone, 40);
  const shopRef = db.doc(`shops/${shopId}`);
  await db.runTransaction(async tx => {
    const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const [memberSnap, shopSnap] = await Promise.all([tx.get(memberRef), tx.get(shopRef)]);
    if (!memberSnap.exists || memberSnap.data().status !== 'active' ||
        memberSnap.data().permissions?.['shop.update'] !== true) {
      fail('permission-denied', 'اجازه ویرایش فروشگاه را ندارید.');
    }
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    const before = shopSnap.data();
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const updateFields = {
      ...safeChange, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid,
      revision: Number(before.revision || 1) + 1, operationId, lastAuditId: audit.id
    };
    const after = { ...before, ...updateFields };
    tx.update(shopRef, updateFields);
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: shopId, operation: 'shop_updated',
      before, after, operationId
    }));
  });
  return { updated: true };
});

exports.createInvite = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const email = cleanText(request.data?.email, 254).toLowerCase();
  if (!shopId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('invalid-argument', 'فروشگاه یا ایمیل معتبر نیست.');
  const permissions = validatePermissions(request.data?.permissions || {});
  if (permissions['members.update_permissions'] || permissions['members.update_role'] ||
      permissions['members.suspend'] || permissions['shop.update'] || permissions['devices.revoke']) {
    fail('invalid-argument', 'دعوت‌نامه نمی‌تواند مجوزهای مدیریتی حساس اعطا کند.');
  }
  const inviteId = crypto.createHash('sha256').update(email, 'utf8').digest('hex');
  const inviteRef = db.doc(`shops/${shopId}/invites/${inviteId}`);
  const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
  const shopRef = db.doc(`shops/${shopId}`);
  const emailIndexRef = db.doc(`shops/${shopId}/membersByEmail/${Buffer.from(email, 'utf8').toString('base64url')}`);
  await db.runTransaction(async tx => {
    const [memberSnap, shopSnap, current, existingMember] = await Promise.all([
      tx.get(memberRef), tx.get(shopRef), tx.get(inviteRef), tx.get(emailIndexRef)
    ]);
    if (!memberSnap.exists || memberSnap.data().status !== 'active' ||
        memberSnap.data().permissions?.['members.invite'] !== true) {
      fail('permission-denied', 'اجازه دعوت عضو را ندارید.');
    }
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    for (const [permission, enabled] of Object.entries(permissions)) {
      if (enabled && memberSnap.data().permissions?.[permission] !== true) {
        fail('permission-denied', 'نمی‌توانید مجوزی بالاتر از دسترسی خودتان اعطا کنید.');
      }
    }
    if (existingMember.exists) fail('already-exists', 'این ایمیل قبلاً عضو فروشگاه شده است.');
    if (current.exists && current.data().status === 'pending' && current.data().expiresAt?.toMillis?.() > Date.now()) {
      fail('already-exists', 'برای این ایمیل دعوت‌نامه فعال وجود دارد.');
    }
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const after = {
      email, permissions, role: 'member', status: 'pending',
      invitedBy: actor.uid, createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000),
      revision: Number(current.exists ? current.data().revision || 1 : 0) + 1,
      operationId, lastAuditId: audit.id
    };
    tx.set(inviteRef, after);
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: inviteId, operation: 'invite_created',
      before: current.exists ? current.data() : null, after, operationId
    }));
  });
  return { inviteId };
});

exports.revokeInvite = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const inviteId = cleanText(request.data?.inviteId, 256);
  if (!shopId || !inviteId) fail('invalid-argument', 'شناسه دعوت‌نامه معتبر نیست.');
  const inviteRef = db.doc(`shops/${shopId}/invites/${inviteId}`);
  await db.runTransaction(async tx => {
    const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const shopSnap = await tx.get(db.doc(`shops/${shopId}`));
    const [memberSnap, inviteSnap] = await Promise.all([tx.get(memberRef), tx.get(inviteRef)]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' ||
        memberSnap.data().permissions?.['members.invite'] !== true) {
      fail('permission-denied', 'اجازه لغو دعوت‌نامه را ندارید.');
    }
    if (!inviteSnap.exists || inviteSnap.data().status !== 'pending') {
      fail('not-found', 'دعوت‌نامه فعال پیدا نشد.');
    }
    const before = inviteSnap.data();
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const after = {
      ...before, status: 'revoked', revokedBy: actor.uid, revokedAt: FieldValue.serverTimestamp(),
      revision: Number(before.revision || 1) + 1, operationId, lastAuditId: audit.id
    };
    tx.update(inviteRef, {
      status: after.status, revokedBy: after.revokedBy, revokedAt: after.revokedAt,
      revision: after.revision, operationId, lastAuditId: audit.id
    });
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: inviteId, operation: 'invite_revoked',
      before, after, operationId
    }));
  });
  return { revoked: true };
});

exports.acceptInvite = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const inviteId = cleanText(request.data?.inviteId, 256);
  if (!shopId || !inviteId) fail('invalid-argument', 'شناسه دعوت‌نامه معتبر نیست.');
  const inviteRef = db.doc(`shops/${shopId}/invites/${inviteId}`);
  const shopRef = db.doc(`shops/${shopId}`);
  const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
  const emailIndexRef = db.doc(`shops/${shopId}/membersByEmail/${Buffer.from(actor.email, 'utf8').toString('base64url')}`);
  await db.runTransaction(async tx => {
    const [shopSnap, inviteSnap, memberSnap, emailSnap] = await Promise.all([
      tx.get(shopRef), tx.get(inviteRef), tx.get(memberRef), tx.get(emailIndexRef)
    ]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!inviteSnap.exists) fail('not-found', 'دعوت‌نامه پیدا نشد.');
    const invite = inviteSnap.data();
    if (invite.email !== actor.email || invite.status !== 'pending' ||
        !(invite.expiresAt instanceof Timestamp) || invite.expiresAt.toMillis() <= Date.now()) {
      fail('permission-denied', 'دعوت‌نامه منقضی یا متعلق به این حساب نیست.');
    }
    if (memberSnap.exists || emailSnap.exists) fail('already-exists', 'این حساب قبلاً عضو فروشگاه شده است.');
    const memberAudit = auditRef(shopId);
    const inviteAudit = auditRef(shopId);
    const memberOperationId = crypto.randomUUID();
    const inviteOperationId = crypto.randomUUID();
    const member = {
      uid: actor.uid, email: actor.email, role: 'member', status: 'active',
      permissions: validatePermissions(invite.permissions),
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      createdBy: actor.uid, invitedBy: invite.invitedBy,
      revision: 1, operationId: memberOperationId, lastAuditId: memberAudit.id
    };
    const inviteAfter = {
      ...invite, status: 'accepted', acceptedBy: actor.uid,
      acceptedAt: FieldValue.serverTimestamp(), revision: Number(invite.revision || 1) + 1,
      operationId: inviteOperationId, lastAuditId: inviteAudit.id
    };
    tx.create(memberRef, member);
    tx.create(emailIndexRef, { uid: actor.uid, email: actor.email });
    tx.update(inviteRef, {
      status: inviteAfter.status, acceptedBy: inviteAfter.acceptedBy, acceptedAt: inviteAfter.acceptedAt,
      revision: inviteAfter.revision, operationId: inviteOperationId, lastAuditId: inviteAudit.id
    });
    tx.create(memberAudit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: actor.uid, operation: 'member_joined',
      before: null, after: member, operationId: memberOperationId
    }));
    tx.create(inviteAudit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: inviteId, operation: 'invite_accepted',
      before: invite, after: inviteAfter, operationId: inviteOperationId
    }));
  });
  return { accepted: true };
});

exports.updateMemberAccess = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const targetUid = cleanText(request.data?.targetUid, 128);
  if (!shopId || !targetUid || targetUid === actor.uid) fail('invalid-argument', 'عضو هدف معتبر نیست؛ تغییر مجوز خود مجاز نیست.');
  const change = request.data?.change;
  if (!change || typeof change !== 'object' || Array.isArray(change)) fail('invalid-argument', 'تغییرات معتبر نیست.');
  const memberRef = db.doc(`shops/${shopId}/members/${targetUid}`);
  await db.runTransaction(async tx => {
    const actorRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const shopRef = db.doc(`shops/${shopId}`);
    const [actorSnap, targetSnap, shopSnap] = await Promise.all([tx.get(actorRef), tx.get(memberRef), tx.get(shopRef)]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!actorSnap.exists || actorSnap.data().status !== 'active') fail('permission-denied', 'عضویت فعال لازم است.');
    if (!targetSnap.exists) fail('not-found', 'عضو پیدا نشد.');
    const actorPerms = actorSnap.data().permissions || {};
    const before = targetSnap.data();
    if (before.role === 'owner') fail('permission-denied', 'مالک فروشگاه قابل تغییر نیست.');
    const after = { ...before, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid };
    let changed = false;
    if (change.permissions !== undefined) {
      if (actorPerms['members.update_permissions'] !== true) fail('permission-denied', 'اجازه تغییر مجوزها را ندارید.');
      after.permissions = validatePermissions(change.permissions);
      if (!canGrantPermissions(actorPerms, after.permissions)) {
        fail('permission-denied', 'نمی‌توانید مجوزی بالاتر از دسترسی خودتان اعطا کنید.');
      }
      changed = JSON.stringify(after.permissions) !== JSON.stringify(before.permissions || {});
    }
    if (change.role !== undefined) {
      if (actorPerms['members.update_role'] !== true || !['admin', 'member'].includes(change.role)) {
        fail('permission-denied', 'تغییر نقش مجاز نیست.');
      }
      if (after.role !== change.role) changed = true;
      after.role = change.role;
    }
    if (change.status !== undefined) {
      if (actorPerms['members.suspend'] !== true || !['active', 'suspended'].includes(change.status)) {
        fail('permission-denied', 'تغییر وضعیت مجاز نیست.');
      }
      if (after.status !== change.status) changed = true;
      after.status = change.status;
    }
    if (!changed) fail('invalid-argument', 'هیچ تغییر معتبری ارسال نشده است.');
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    after.revision = Number(before.revision || 1) + 1;
    after.operationId = operationId;
    after.lastAuditId = audit.id;
    tx.update(memberRef, after);
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: targetUid, operation: 'member_access_changed',
      before, after, operationId
    }));
  });
  return { updated: true };
});

exports.registerDevice = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const deviceKey = cleanText(request.data?.deviceKey, 128);
  const appVersion = cleanText(request.data?.appVersion, 32);
  if (!shopId || deviceKey.length < 16) fail('invalid-argument', 'شناسه نصب معتبر نیست.');
  const result = await db.runTransaction(async tx => {
    const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const [shopSnap, memberSnap] = await Promise.all([tx.get(db.doc(`shops/${shopId}`)), tx.get(memberRef)]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' || memberSnap.data().permissions?.['devices.register'] !== true) {
      fail('permission-denied', 'اجازه ثبت دستگاه را ندارید.');
    }
    const refs = DEVICE_SLOTS.map(id => db.doc(`shops/${shopId}/deviceSlots/${id}`));
    const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
    if (snaps.some(s => s.exists && s.data().deviceKey === deviceKey)) {
      const existing = snaps.find(s => s.exists && s.data().deviceKey === deviceKey);
      if (existing.data().uid !== actor.uid || existing.data().status !== 'active') fail('permission-denied', 'این دستگاه قبلاً به حساب دیگری متصل شده است.');
      return { slotId: existing.id, alreadyRegistered: true };
    }
    const entitlement = assertShopEntitlement(shopSnap.data());
    const deviceLimit = Math.max(1, Math.min(DEVICE_SLOTS.length, Number(entitlement.deviceLimit) || 0));
    const index = snaps.slice(0, deviceLimit).findIndex(s => !s.exists || s.data().status !== 'active');
    if (index < 0) fail('resource-exhausted', `ظرفیت ${deviceLimit} دستگاه اشتراک تکمیل است.`);
    const slotId = DEVICE_SLOTS[index];
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const deviceRecord = {
      uid: actor.uid, deviceKey, appVersion, status: 'active',
      registeredAt: FieldValue.serverTimestamp(), lastSeenAt: FieldValue.serverTimestamp(),
      revision: 1, operationId, lastAuditId: audit.id
    };
    tx.set(refs[index], deviceRecord);
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: slotId, operation: 'device_registered',
      before: null, after: deviceRecord, operationId
    }));
    return { slotId, alreadyRegistered: false };
  });
  return result;
});

exports.heartbeatDevice = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const slotId = cleanText(request.data?.slotId, 32);
  const deviceKey = cleanText(request.data?.deviceKey, 128);
  if (!DEVICE_SLOTS.includes(slotId) || deviceKey.length < 16) fail('invalid-argument', 'دستگاه معتبر نیست.');
  const ref = db.doc(`shops/${shopId}/deviceSlots/${slotId}`);
  await db.runTransaction(async tx => {
    const [shopSnap, memberSnap] = await Promise.all([
      tx.get(db.doc(`shops/${shopId}`)), tx.get(db.doc(`shops/${shopId}/members/${actor.uid}`))
    ]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' || memberSnap.data().permissions?.['devices.heartbeat'] !== true) {
      fail('permission-denied', 'اجازه ثبت وضعیت دستگاه را ندارید.');
    }
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().uid !== actor.uid || snap.data().deviceKey !== deviceKey || snap.data().status !== 'active') {
      fail('permission-denied', 'این دستگاه فعال نیست یا به حساب شما تعلق ندارد.');
    }
    tx.update(ref, { lastSeenAt: FieldValue.serverTimestamp(), appVersion: cleanText(request.data?.appVersion, 32) });
  });
  return { updated: true };
});

exports.revokeDevice = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const slotId = cleanText(request.data?.slotId, 32);
  if (!DEVICE_SLOTS.includes(slotId)) fail('invalid-argument', 'شناسه دستگاه معتبر نیست.');
  const ref = db.doc(`shops/${shopId}/deviceSlots/${slotId}`);
  await db.runTransaction(async tx => {
    const [shopSnap, memberSnap] = await Promise.all([
      tx.get(db.doc(`shops/${shopId}`)), tx.get(db.doc(`shops/${shopId}/members/${actor.uid}`))
    ]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' || memberSnap.data().permissions?.['devices.revoke'] !== true) {
      fail('permission-denied', 'اجازه لغو دستگاه را ندارید.');
    }
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().status !== 'active') fail('not-found', 'دستگاه فعال پیدا نشد.');
    const before = snap.data();
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const after = {
      ...before, status: 'revoked', revokedAt: FieldValue.serverTimestamp(), revokedBy: actor.uid,
      revision: Number(before.revision || 1) + 1, operationId, lastAuditId: audit.id
    };
    tx.update(ref, {
      status: after.status, revokedAt: after.revokedAt, revokedBy: after.revokedBy,
      revision: after.revision, operationId, lastAuditId: audit.id
    });
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: slotId, operation: 'device_revoked',
      before, after, operationId
    }));
  });
  return { revoked: true };
});


const FINANCIAL_RECORD_TYPES = new Set(['transaction', 'expense', 'cash_entry', 'tombstone', 'journal', 'stock_movement', 'settlement', 'account']);

function validateFinancialPayload(type, payload) {
  if (!FINANCIAL_RECORD_TYPES.has(type) || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('invalid-argument', 'نوع یا محتوای سند مالی معتبر نیست.');
  }
  const allowed = {
    transaction: ['id', 'kind', 'direction', 'date', 'time', 'name', 'phone', 'type', 'weight', 'carat', 'price', 'total', 'note', 'numberRate', 'nationalId', 'cardNumber', 'sheba', 'buyExtra', 'assayNo', 'lab', 'assayCarat', 'beforeWeight', 'afterWeight', 'base', 'wage', 'profit', 'tax', 'wagePercent', 'profitPercent', 'taxPercent', 'paidAmount', 'remainingAmount', 'paymentStatus', 'paymentHistory', 'invoice', 'count', 'unit', 'editedAt'],
    expense: ['id', 'category', 'amount', 'date', 'time', 'payer', 'method', 'note', 'editedAt'],
    cash_entry: ['id', 'direction', 'amount', 'note', 'date', 'time'],
    tombstone: ['targetRecordId', 'targetType', 'deletedAt', 'before'],
    journal: ['id', 'currency', 'debit', 'credit', 'lines', 'sourceId', 'reversalOf', 'entryDate', 'memo', 'kind', 'operation', 'reason', 'createdAt'],
    stock_movement: ['kind', 'quantityMilli', 'unit', 'currencyType', 'sourceId', 'reason', 'entryDate', 'id', 'operation', 'reversalOf', 'createdAt'],
    settlement: ['transactionId', 'amount', 'direction', 'method', 'date', 'note'],
    account: ['accountCode', 'name', 'normalSide', 'active']
  }[type];
  if (Object.keys(payload).some(key => !allowed.includes(key))) {
    fail('invalid-argument', 'فیلد ناشناخته در سند مالی وجود دارد.');
  }
  const data = { ...payload };
  if (type === 'transaction') {
    if (!['sale', 'buy', 'molten', 'currency'].includes(data.kind) ||
        !Number.isSafeInteger(data.total) || data.total <= 0 ||
        typeof data.date !== 'string' || data.date.length > 32 ||
        (data.direction !== undefined && !['sale', 'buy'].includes(data.direction)) ||
        (data.paidAmount !== undefined && (!Number.isSafeInteger(data.paidAmount) || data.paidAmount < 0 || data.paidAmount > data.total)) ||
        (data.editedAt !== undefined && (typeof data.editedAt !== 'string' || data.editedAt.length > 40)) ||
        (data.id === undefined || !['string', 'number'].includes(typeof data.id))) {
      fail('invalid-argument', 'اطلاعات معامله معتبر نیست.');
    }
  } else if (type === 'expense') {
    if ((data.id === undefined || !['string', 'number'].includes(typeof data.id)) ||
        !cleanText(data.category, 120) || !Number.isSafeInteger(data.amount) || data.amount <= 0 ||
        typeof data.date !== 'string' || data.date.length > 32 ||
        (data.editedAt !== undefined && (typeof data.editedAt !== 'string' || data.editedAt.length > 40))) {
      fail('invalid-argument', 'اطلاعات هزینه معتبر نیست.');
    }
  } else if (type === 'cash_entry') {
    if ((data.id === undefined || !['string', 'number'].includes(typeof data.id)) ||
        !['in', 'out'].includes(data.direction) || !Number.isSafeInteger(data.amount) || data.amount <= 0 ||
        typeof data.date !== 'string' || data.date.length > 32) {
      fail('invalid-argument', 'اطلاعات صندوق معتبر نیست.');
    }
  } else if (type === 'tombstone') {
    if (!/^(tx|expense|cash|journal|stock)-[A-Za-z0-9_-]{1,128}$/.test(data.targetRecordId) ||
        !['transaction', 'expense'].includes(data.targetType) ||
        typeof data.deletedAt !== 'string' || data.deletedAt.length > 40 ||
        !data.before || typeof data.before !== 'object' || Array.isArray(data.before)) {
      fail('invalid-argument', 'سند حذف‌شده معتبر نیست.');
    }
  } else if (type === 'journal') {
    if (data.currency !== 'IRR_TOMAN' || !Number.isSafeInteger(data.debit) ||
        !Number.isSafeInteger(data.credit) || data.debit <= 0 || data.debit !== data.credit ||
        !Array.isArray(data.lines) || data.lines.length < 2 || data.lines.length > 100) {
      fail('invalid-argument', 'سند حسابداری باید با تومان صحیح و بدهکار/بستانکار برابر ثبت شود.');
    }
    let debit = 0;
    let credit = 0;
    for (const line of data.lines) {
      if (!line || typeof line !== 'object' || Array.isArray(line) ||
          typeof line.accountCode !== 'string' || !line.accountCode.trim() ||
          !Number.isSafeInteger(line.debit) || !Number.isSafeInteger(line.credit) ||
          line.debit < 0 || line.credit < 0 || ((line.debit > 0) === (line.credit > 0))) {
        fail('invalid-argument', 'ردیف سند حسابداری معتبر نیست.');
      }
      debit += line.debit;
      credit += line.credit;
      if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) {
        fail('invalid-argument', 'جمع سند از محدوده عددی امن خارج است.');
      }
    }
    if (debit !== data.debit || credit !== data.credit || debit !== credit) {
      fail('invalid-argument', 'جمع ردیف‌های سند با جمع بدهکار و بستانکار برابر نیست.');
    }
  } else if (type === 'stock_movement') {
    if (!Number.isSafeInteger(data.quantityMilli) || data.quantityMilli === 0 ||
        !['mg_18k_equivalent', 'currency_milli'].includes(data.unit) ||
        (data.unit === 'currency_milli' && !cleanText(data.currencyType, 80))) {
      fail('invalid-argument', 'گردش موجودی معتبر نیست.');
    }
  } else if (type === 'settlement') {
    if (!cleanText(data.transactionId, 128) || !Number.isSafeInteger(data.amount) ||
        data.amount <= 0 || !['in', 'out'].includes(data.direction)) {
      fail('invalid-argument', 'اطلاعات تسویه معتبر نیست.');
    }
  } else if (type === 'account') {
    if (!cleanText(data.accountCode, 80) || !cleanText(data.name, 120) ||
        !['debit', 'credit'].includes(data.normalSide) ||
        (data.active !== undefined && typeof data.active !== 'boolean')) {
      fail('invalid-argument', 'تعریف حساب معتبر نیست.');
    }
  }
  if (JSON.stringify(data).length > 100000) fail('invalid-argument', 'حجم سند مالی بیش از حد مجاز است.');
  return data;
}


function marketBucketId(contribution) {
  return crypto.createHash('sha256').update(`${contribution.period}|${contribution.kind}|${contribution.direction}`).digest('hex');
}
function marketMetrics(contribution, sign) {
  const prefix = contribution.direction === 'sale' ? 'sale' : 'buy';
  return { count: sign, amountToman: sign * contribution.amountToman,
    [`${prefix}Count`]: sign, [`${prefix}AmountToman`]: sign * contribution.amountToman };
}
function addMarketMetrics(target, contribution, sign) {
  for (const [key, value] of Object.entries(marketMetrics(contribution, sign))) target[key] = (target[key] || 0) + value;
}

async function applyMarketRecordChange(tx, shopId, recordId, before, after, enabled) {
  let previous = marketInsights.deriveMarketContribution({ recordId, record: before, enabled: enabled && before?.type === 'transaction' });
  const next = marketInsights.deriveMarketContribution({ recordId, record: after, enabled: enabled && after?.type === 'transaction' });
  let previousId = previous ? marketBucketId(previous) : null;
  const nextId = next ? marketBucketId(next) : null;
  const initialIds = [...new Set([previousId, nextId].filter(Boolean))];
  const refs = new Map(initialIds.map(id => [id, {
    shop: db.doc(`shops/${shopId}/marketInsightsBuckets/${id}`),
    global: db.doc(`marketInsightBuckets/${id}`)
  }]));
  const snapshots = new Map();
  for (const [id, pair] of refs) {
    const [shopSnap, globalSnap] = await Promise.all([tx.get(pair.shop), tx.get(pair.global)]);
    snapshots.set(id, { shop: shopSnap, global: globalSnap });
  }
  // Existing transactions predate participation. Only subtract a previous
  // contribution if this shop's private bucket proves it was already counted.
  if (previous && !snapshots.get(previousId)?.shop.exists) {
    previous = null;
    previousId = null;
  }
  const ids = [...new Set([previousId, nextId].filter(Boolean))];
  if (!ids.length) return;
  const deltas = new Map(ids.map(id => [id, { count: 0, amountToman: 0, saleCount: 0, saleAmountToman: 0, buyCount: 0, buyAmountToman: 0 }]));
  if (previous) addMarketMetrics(deltas.get(previousId), previous, -1);
  if (next) addMarketMetrics(deltas.get(nextId), next, 1);
  for (const id of ids) {
    const pair = refs.get(id), snapshot = snapshots.get(id), delta = deltas.get(id);
    const oldShopCount = snapshot.shop.exists ? Number(snapshot.shop.data().count || 0) : 0;
    const newShopCount = oldShopCount + delta.count;
    if (newShopCount < 0) fail('internal', 'آمار مشارکت فروشگاه ناسازگار است.');
    const shopOld = snapshot.shop.exists ? snapshot.shop.data() : {};
    const global = snapshot.global.exists ? snapshot.global.data() : {};
    const source = nextId === id ? next : previous;
    const shopPatch = {
      period: source.period, kind: source.kind, direction: source.direction,
      count: newShopCount, amountToman: Number(shopOld.amountToman || 0) + delta.amountToman,
      saleCount: Number(shopOld.saleCount || 0) + delta.saleCount,
      saleAmountToman: Number(shopOld.saleAmountToman || 0) + delta.saleAmountToman,
      buyCount: Number(shopOld.buyCount || 0) + delta.buyCount,
      buyAmountToman: Number(shopOld.buyAmountToman || 0) + delta.buyAmountToman,
      updatedAt: FieldValue.serverTimestamp()
    };
    if (newShopCount === 0) tx.delete(pair.shop);
    else tx.set(pair.shop, shopPatch);
    const distinctDelta = oldShopCount === 0 && newShopCount > 0 ? 1 : oldShopCount > 0 && newShopCount === 0 ? -1 : 0;
    const globalPatch = {
      period: source.period, kind: source.kind, direction: source.direction,
      count: Number(global.count || 0) + delta.count,
      amountToman: Number(global.amountToman || 0) + delta.amountToman,
      saleCount: Number(global.saleCount || 0) + delta.saleCount,
      saleAmountToman: Number(global.saleAmountToman || 0) + delta.saleAmountToman,
      buyCount: Number(global.buyCount || 0) + delta.buyCount,
      buyAmountToman: Number(global.buyAmountToman || 0) + delta.buyAmountToman,
      distinctShopCount: Number(global.distinctShopCount || 0) + distinctDelta,
      updatedAt: FieldValue.serverTimestamp()
    };
    if (globalPatch.count < 0 || globalPatch.distinctShopCount < 0) fail('internal', 'تجمیع آمار بازار ناسازگار است.');
    tx.set(pair.global, globalPatch);
  }
}

exports.saveFinancialRecord = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const recordId = cleanText(request.data?.recordId, 128) || crypto.randomUUID();
  const recordType = cleanText(request.data?.recordType, 40);
  const operationId = cleanText(request.data?.operationId, 128);
  const expectedRevision = request.data?.expectedRevision;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(shopId) || !/^[A-Za-z0-9_-]{1,128}$/.test(recordId) ||
      !/^[A-Za-z0-9_-]{8,128}$/.test(operationId)) {
    fail('invalid-argument', 'شناسه فروشگاه، سند یا عملیات معتبر نیست.');
  }
  if (expectedRevision !== undefined &&
      (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
    fail('invalid-argument', 'نسخه مورد انتظار معتبر نیست.');
  }
  const data = validateFinancialPayload(recordType, request.data?.payload);
  const recordRef = db.doc(`shops/${shopId}/records/${recordId}`);
  const receiptRef = db.doc(`shops/${shopId}/operationReceipts/${operationId}`);
  const result = await db.runTransaction(async tx => {
    const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const [shopSnap, memberSnap, receiptSnap, recordSnap] = await Promise.all([
      tx.get(db.doc(`shops/${shopId}`)), tx.get(memberRef), tx.get(receiptRef), tx.get(recordRef)
    ]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active') fail('permission-denied', 'عضویت فعال لازم است.');
    const permissions = memberSnap.data().permissions || {};
    if (permissions['accounting.post'] !== true) fail('permission-denied', 'اجازه ثبت اسناد حسابداری را ندارید.');
    if (receiptSnap.exists) {
      const receipt = receiptSnap.data();
      if (receipt.actorUid !== actor.uid || receipt.entityId !== recordId) {
        fail('already-exists', 'شناسه عملیات قبلاً برای سند دیگری استفاده شده است.');
      }
      return { recordId, revision: receipt.revision, duplicate: true };
    }
    const before = recordSnap.exists ? recordSnap.data() : null;
    const operation = before ? 'update' : 'create';
    if (!before && permissions['records.create'] === false) fail('permission-denied', 'اجازه ایجاد سند را ندارید.');
    if (before && permissions['records.update'] !== true) fail('permission-denied', 'اجازه ویرایش سند را ندارید.');
    if (before && before.type !== recordType) fail('failed-precondition', 'نوع سند قابل تغییر نیست.');
    if (before && expectedRevision !== before.revision) fail('failed-precondition', 'سند توسط کاربر دیگری تغییر کرده است؛ ابتدا نسخه تازه را دریافت کنید.');
    if (!before && expectedRevision !== undefined && expectedRevision !== 0) {
      fail('failed-precondition', 'سند وجود ندارد یا نسخه مورد انتظار تغییر کرده است.');
    }
    const revision = Number(before?.revision || 0) + 1;
    const audit = auditRef(shopId);
    const after = {
      ...(before || {}), shopId, type: recordType, data,
      createdBy: before?.createdBy || actor.uid,
      createdAt: before?.createdAt || FieldValue.serverTimestamp(),
      updatedBy: actor.uid, updatedAt: FieldValue.serverTimestamp(),
      revision, operationId, lastAuditId: audit.id
    };
    await applyMarketRecordChange(tx, shopId, recordId, before, after, shopSnap.data().marketInsights?.enabled === true);
    if (before) tx.update(recordRef, after);
    else tx.create(recordRef, after);

    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: recordId, operation,
      before, after, operationId
    }));
    tx.create(receiptRef, {
      shopId, operationId, actorUid: actor.uid, entityId: recordId,
      revision, operation, createdAt: FieldValue.serverTimestamp()
    });
    return { recordId, revision, duplicate: false };
  });
  return result;
});

exports.__test = { validatePermissions, canGrantPermissions, validateFinancialPayload, validateMarketInsightsConsent, ...marketInsights, DEVICE_SLOTS, KNOWN_PERMISSIONS };


exports.getShopSubscription = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  if (!shopId) fail('invalid-argument', 'شناسه فروشگاه معتبر نیست.');
  const [shopSnap, memberSnap] = await Promise.all([
    db.doc(`shops/${shopId}`).get(),
    db.doc(`shops/${shopId}/members/${actor.uid}`).get()
  ]);
  if (!shopSnap.exists || !memberSnap.exists || memberSnap.data().status !== 'active' ||
      memberSnap.data().permissions?.['subscription.read'] !== true) {
    fail('permission-denied', 'اجازه مشاهده وضعیت اشتراک را ندارید.');
  }
  const sub = shopSnap.data().subscription || null;
  const active = !!sub && sub.status === 'active' && (
    (sub.plan === 'lifetime' && sub.expiresAt === null) ||
    (sub.plan !== 'lifetime' && sub.expiresAt instanceof Timestamp && sub.expiresAt.toMillis() > Date.now())
  );
  return {
    plan: sub?.plan || 'unconfigured',
    status: active ? 'active' : (['suspended', 'revoked'].includes(sub?.status) ? sub.status : 'expired'),
    startedAt: sub?.startedAt?.toMillis?.() || null,
    expiresAt: sub?.expiresAt?.toMillis?.() || null,
    deviceLimit: Number.isSafeInteger(sub?.deviceLimit) ? sub.deviceLimit : 0,
    revision: Number(sub?.revision || 0)
  };
});

exports.setShopSubscription = onCall(async (request) => {
  const actor = requireAuth(request);
  if (request.auth?.token?.platformAdmin !== true) {
    fail('permission-denied', 'این عملیات فقط برای مدیر پلتفرم مجاز است.');
  }
  const shopId = cleanText(request.data?.shopId, 128);
  const plan = cleanText(request.data?.plan, 24);
  const status = cleanText(request.data?.status, 16);
  const durationDays = request.data?.durationDays;
  const reason = cleanText(request.data?.reason, 300);
  if (!shopId || !Object.hasOwn(COMMERCIAL_PLANS, plan) ||
      !['active', 'suspended', 'revoked'].includes(status) || reason.length < 5 ||
      (durationDays !== undefined && (!Number.isSafeInteger(durationDays) || durationDays < 1 || durationDays > 3650 || plan === 'lifetime'))) {
    fail('invalid-argument', 'اطلاعات اشتراک معتبر نیست.');
  }
  const shopRef = db.doc(`shops/${shopId}`);
  await db.runTransaction(async tx => {
    const shopSnap = await tx.get(shopRef);
    if (!shopSnap.exists) fail('not-found', 'فروشگاه پیدا نشد.');
    const before = shopSnap.data().subscription || null;
    const now = Date.now();
    const days = durationDays ?? COMMERCIAL_PLANS[plan].days;
    const expiresAt = status === 'active' && days !== null
      ? Timestamp.fromMillis(now + days * 86400000) : null;
    const after = {
      plan, status, startedAt: Timestamp.fromMillis(now), expiresAt,
      deviceLimit: COMMERCIAL_PLANS[plan].deviceLimit,
      revision: Number(before?.revision || 0) + 1,
      changedBy: actor.uid, changedAt: Timestamp.fromMillis(now), reason
    };
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    tx.update(shopRef, { subscription: after, updatedAt: FieldValue.serverTimestamp() });
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email,
      entityId: shopId, operation: 'subscription_' + status,
      before, after, operationId
    }));
  });
  return { updated: true, plan, status };
});


function marketCountBand(value) {
  const count = Math.max(0, Math.floor(Number(value) || 0));
  if (count < 10) return 'کمتر از ۱۰';
  if (count < 50) return '۱۰ تا ۴۹';
  if (count < 100) return '۵۰ تا ۹۹';
  return `${Math.floor(count / 100) * 100}+`;
}
function marketAmountBand(value) {
  const amount = Math.max(0, Number(value) || 0);
  if (amount < 100000000) return 'کمتر از ۱۰۰ میلیون تومان';
  if (amount < 1000000000) return `${Math.floor(amount / 100000000) * 100} تا ${Math.floor(amount / 100000000) * 100 + 99} میلیون تومان`;
  return `${Math.floor(amount / 1000000000)} میلیارد تومان به بالا`;
}

e strict';

const crypto = require('node:crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const marketInsights = require('./market-insights');

initializeApp();
const db = getFirestore();

const OWNER_PERMISSIONS = Object.freeze({
  'records.read_all': true, 'records.create': true, 'records.update': true,
  'records.soft_delete': true, 'records.restore': true, 'records.void': true,
  'members.read': true, 'members.invite': true, 'members.update_permissions': true,
  'members.update_role': true, 'members.suspend': true,
  'devices.read': true, 'devices.register': true, 'devices.heartbeat': true, 'devices.revoke': true,
  'audit.read': true, 'subscription.read': true, 'shop.update': true,
  'cash.create': true, 'cash.update': true, 'expenses.create': true, 'expenses.update': true,
  'accounting.post': true, 'reports.export': true
});
const KNOWN_PERMISSIONS = new Set(Object.keys(OWNER_PERMISSIONS));
const DEVICE_SLOTS = ['slot-1', 'slot-2', 'slot-3', 'slot-4', 'slot-5'];

function fail(code, message) { throw new HttpsError(code, message); }
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}
const COMMERCIAL_PLANS = Object.freeze({
  trial: { days: 14, deviceLimit: 5 },
  monthly: { days: 30, deviceLimit: 5 },
  quarterly: { days: 90, deviceLimit: 5 },
  semiannual: { days: 180, deviceLimit: 5 },
  annual: { days: 365, deviceLimit: 5 },
  lifetime: { days: null, deviceLimit: 5 }
});

function assertShopEntitlement(shop) {
  const entitlement = shop?.subscription;
  if (!entitlement || entitlement.status !== 'active') {
    fail('failed-precondition', 'اشتراک این فروشگاه فعال نیست؛ برای تمدید با پشتیبانی تماس بگیرید.');
  }
  if (entitlement.plan === 'lifetime') {
    if (entitlement.expiresAt !== null) fail('failed-precondition', 'اعتبار اشتراک دائمی نامعتبر است.');
  } else if (!(entitlement.expiresAt instanceof Timestamp)) {
    fail('failed-precondition', 'تاریخ پایان اشتراک معتبر نیست.');
  } else if (entitlement.expiresAt.toMillis() <= Date.now()) {
    fail('failed-precondition', 'اشتراک این فروشگاه منقضی شده است.');
  }
  if (!Number.isSafeInteger(entitlement.deviceLimit) || entitlement.deviceLimit < 1 || entitlement.deviceLimit > DEVICE_SLOTS.length) {
    fail('failed-precondition', 'محدودیت دستگاه اشتراک معتبر نیست.');
  }
  return entitlement;
}

function validateMarketInsightsConsent(enabled, consentVersion) {
  if (typeof enabled !== 'boolean') fail('invalid-argument', 'وضعیت مشارکت باید روشن یا خاموش باشد.');
  if (enabled && (typeof consentVersion !== 'string' || !/^market-insights-v[1-9][0-9]{0,2}$/.test(consentVersion))) {
    fail('invalid-argument', 'نسخه رضایت‌نامه معتبر نیست.');
  }
  if (!enabled && consentVersion !== undefined &&
      (typeof consentVersion !== 'string' || !/^market-insights-v[1-9][0-9]{0,2}$/.test(consentVersion))) {
    fail('invalid-argument', 'نسخه رضایت‌نامه معتبر نیست.');
  }
  return { enabled, consentVersion: enabled ? consentVersion : (consentVersion || null) };
}

function requireAuth(request) {
  if (!request.auth) fail('unauthenticated', 'ورود به حساب کاربری لازم است.');
  if (request.auth.token.email_verified !== true || typeof request.auth.token.email !== 'string') {
    fail('permission-denied', 'ایمیل حساب باید تأیید شده باشد.');
  }
  return { uid: request.auth.uid, email: request.auth.token.email.trim().toLowerCase() };
}
function validatePermissions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('invalid-argument', 'ساختار مجوزها معتبر نیست.');
  }
  const out = {};
  for (const [key, enabled] of Object.entries(value)) {
    if (!KNOWN_PERMISSIONS.has(key) || typeof enabled !== 'boolean') {
      fail('invalid-argument', 'مجوز ناشناخته یا مقدار نامعتبر است.');
    }
    out[key] = enabled;
  }
  // Shared read/create are on by default for ordinary members unless explicitly disabled.
  if (!Object.hasOwn(out, 'records.read_all')) out['records.read_all'] = true;
  if (!Object.hasOwn(out, 'records.create')) out['records.create'] = true;
  return out;
}
function canGrantPermissions(actorPermissions, requestedPermissions) {
  return Object.entries(requestedPermissions).every(([permission, enabled]) =>
    enabled !== true || actorPermissions?.[permission] === true
  );
}

function auditRef(shopId) {
  return db.collection(`shops/${shopId}/auditLogs`).doc(crypto.randomUUID());
}
function auditData({ shopId, actorUid, actorEmail, entityId, operation, before, after, operationId }) {
  return {
    shopId, actorUid, actorEmail: cleanText(actorEmail, 254), entityId, operation,
    operationId: operationId || crypto.randomUUID(),
    revision: Number(after?.revision || 1),
    before: before ?? null,
    after: after ?? null,
    createdAt: FieldValue.serverTimestamp()
  };
}

exports.createShop = onCall(async (request) => {
  const actor = requireAuth(request);
  const name = cleanText(request.data?.name, 120);
  if (name.length < 2) fail('invalid-argument', 'نام فروشگاه معتبر نیست.');
  const shopRef = db.collection('shops').doc();
  const memberRef = shopRef.collection('members').doc(actor.uid);
  const now = FieldValue.serverTimestamp();
  const shopAudit = auditRef(shopRef.id);
  const memberAudit = auditRef(shopRef.id);
  const shopOperationId = crypto.randomUUID();
  const memberOperationId = crypto.randomUUID();
  const shopRecord = {
    ownerUid: actor.uid, name, status: 'active',
    subscription: { plan: 'trial', status: 'active', startedAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() + COMMERCIAL_PLANS.trial.days * 86400000), deviceLimit: COMMERCIAL_PLANS.trial.deviceLimit, revision: 1 },
    createdAt: now, updatedAt: now, schemaVersion: 1,
    marketInsights: { enabled: false, consentVersion: null, updatedAt: null, updatedBy: null },
    revision: 1, operationId: shopOperationId, lastAuditId: shopAudit.id
  };
  const ownerMember = {
    uid: actor.uid, email: actor.email, role: 'owner', status: 'active',
    permissions: { ...OWNER_PERMISSIONS },
    createdAt: now, updatedAt: now, createdBy: actor.uid,
    revision: 1, operationId: memberOperationId, lastAuditId: memberAudit.id
  };
  await db.runTransaction(async tx => {
    tx.create(shopRef, shopRecord);
    tx.create(memberRef, ownerMember);
    tx.create(shopRef.collection('membersByEmail').doc(Buffer.from(actor.email, 'utf8').toString('base64url')), {
      uid: actor.uid, email: actor.email
    });
    tx.create(shopAudit, auditData({
      shopId: shopRef.id, actorUid: actor.uid, actorEmail: actor.email, entityId: shopRef.id,
      operation: 'shop_created', before: null, after: shopRecord,
      operationId: shopOperationId
    }));
    tx.create(memberAudit, auditData({
      shopId: shopRef.id, actorUid: actor.uid, actorEmail: actor.email, entityId: actor.uid,
      operation: 'member_joined', before: null, after: ownerMember,
      operationId: memberOperationId
    }));
  });
  return { shopId: shopRef.id };
});


exports.updateShop = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const change = request.data?.change;
  if (!shopId || !change || typeof change !== 'object' || Array.isArray(change)) {
    fail('invalid-argument', 'اطلاعات ویرایش فروشگاه معتبر نیست.');
  }
  const allowed = new Set(['name', 'address', 'phone', 'settings']);
  if (Object.keys(change).length === 0 || Object.keys(change).some(key => !allowed.has(key))) {
    fail('invalid-argument', 'فیلد غیرمجاز برای ویرایش فروشگاه ارسال شده است.');
  }
  if (change.name !== undefined && cleanText(change.name, 120).length < 2) {
    fail('invalid-argument', 'نام فروشگاه معتبر نیست.');
  }
  if (change.address !== undefined && typeof change.address !== 'string') {
    fail('invalid-argument', 'نشانی فروشگاه معتبر نیست.');
  }
  if (change.phone !== undefined && typeof change.phone !== 'string') {
    fail('invalid-argument', 'شماره تماس فروشگاه معتبر نیست.');
  }
  if (change.settings !== undefined && (!change.settings || typeof change.settings !== 'object' || Array.isArray(change.settings))) {
    fail('invalid-argument', 'تنظیمات فروشگاه معتبر نیست.');
  }
  const safeChange = { ...change };
  if (safeChange.name !== undefined) safeChange.name = cleanText(safeChange.name, 120);
  if (safeChange.address !== undefined) safeChange.address = cleanText(safeChange.address, 500);
  if (safeChange.phone !== undefined) safeChange.phone = cleanText(safeChange.phone, 40);
  const shopRef = db.doc(`shops/${shopId}`);
  await db.runTransaction(async tx => {
    const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const [memberSnap, shopSnap] = await Promise.all([tx.get(memberRef), tx.get(shopRef)]);
    if (!memberSnap.exists || memberSnap.data().status !== 'active' ||
        memberSnap.data().permissions?.['shop.update'] !== true) {
      fail('permission-denied', 'اجازه ویرایش فروشگاه را ندارید.');
    }
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    const before = shopSnap.data();
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const updateFields = {
      ...safeChange, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid,
      revision: Number(before.revision || 1) + 1, operationId, lastAuditId: audit.id
    };
    const after = { ...before, ...updateFields };
    tx.update(shopRef, updateFields);
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: shopId, operation: 'shop_updated',
      before, after, operationId
    }));
  });
  return { updated: true };
});

exports.createInvite = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const email = cleanText(request.data?.email, 254).toLowerCase();
  if (!shopId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('invalid-argument', 'فروشگاه یا ایمیل معتبر نیست.');
  const permissions = validatePermissions(request.data?.permissions || {});
  if (permissions['members.update_permissions'] || permissions['members.update_role'] ||
      permissions['members.suspend'] || permissions['shop.update'] || permissions['devices.revoke']) {
    fail('invalid-argument', 'دعوت‌نامه نمی‌تواند مجوزهای مدیریتی حساس اعطا کند.');
  }
  const inviteId = crypto.createHash('sha256').update(email, 'utf8').digest('hex');
  const inviteRef = db.doc(`shops/${shopId}/invites/${inviteId}`);
  const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
  const shopRef = db.doc(`shops/${shopId}`);
  const emailIndexRef = db.doc(`shops/${shopId}/membersByEmail/${Buffer.from(email, 'utf8').toString('base64url')}`);
  await db.runTransaction(async tx => {
    const [memberSnap, shopSnap, current, existingMember] = await Promise.all([
      tx.get(memberRef), tx.get(shopRef), tx.get(inviteRef), tx.get(emailIndexRef)
    ]);
    if (!memberSnap.exists || memberSnap.data().status !== 'active' ||
        memberSnap.data().permissions?.['members.invite'] !== true) {
      fail('permission-denied', 'اجازه دعوت عضو را ندارید.');
    }
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    for (const [permission, enabled] of Object.entries(permissions)) {
      if (enabled && memberSnap.data().permissions?.[permission] !== true) {
        fail('permission-denied', 'نمی‌توانید مجوزی بالاتر از دسترسی خودتان اعطا کنید.');
      }
    }
    if (existingMember.exists) fail('already-exists', 'این ایمیل قبلاً عضو فروشگاه شده است.');
    if (current.exists && current.data().status === 'pending' && current.data().expiresAt?.toMillis?.() > Date.now()) {
      fail('already-exists', 'برای این ایمیل دعوت‌نامه فعال وجود دارد.');
    }
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const after = {
      email, permissions, role: 'member', status: 'pending',
      invitedBy: actor.uid, createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000),
      revision: Number(current.exists ? current.data().revision || 1 : 0) + 1,
      operationId, lastAuditId: audit.id
    };
    tx.set(inviteRef, after);
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: inviteId, operation: 'invite_created',
      before: current.exists ? current.data() : null, after, operationId
    }));
  });
  return { inviteId };
});

exports.revokeInvite = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const inviteId = cleanText(request.data?.inviteId, 256);
  if (!shopId || !inviteId) fail('invalid-argument', 'شناسه دعوت‌نامه معتبر نیست.');
  const inviteRef = db.doc(`shops/${shopId}/invites/${inviteId}`);
  await db.runTransaction(async tx => {
    const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const shopSnap = await tx.get(db.doc(`shops/${shopId}`));
    const [memberSnap, inviteSnap] = await Promise.all([tx.get(memberRef), tx.get(inviteRef)]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' ||
        memberSnap.data().permissions?.['members.invite'] !== true) {
      fail('permission-denied', 'اجازه لغو دعوت‌نامه را ندارید.');
    }
    if (!inviteSnap.exists || inviteSnap.data().status !== 'pending') {
      fail('not-found', 'دعوت‌نامه فعال پیدا نشد.');
    }
    const before = inviteSnap.data();
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const after = {
      ...before, status: 'revoked', revokedBy: actor.uid, revokedAt: FieldValue.serverTimestamp(),
      revision: Number(before.revision || 1) + 1, operationId, lastAuditId: audit.id
    };
    tx.update(inviteRef, {
      status: after.status, revokedBy: after.revokedBy, revokedAt: after.revokedAt,
      revision: after.revision, operationId, lastAuditId: audit.id
    });
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: inviteId, operation: 'invite_revoked',
      before, after, operationId
    }));
  });
  return { revoked: true };
});

exports.acceptInvite = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const inviteId = cleanText(request.data?.inviteId, 256);
  if (!shopId || !inviteId) fail('invalid-argument', 'شناسه دعوت‌نامه معتبر نیست.');
  const inviteRef = db.doc(`shops/${shopId}/invites/${inviteId}`);
  const shopRef = db.doc(`shops/${shopId}`);
  const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
  const emailIndexRef = db.doc(`shops/${shopId}/membersByEmail/${Buffer.from(actor.email, 'utf8').toString('base64url')}`);
  await db.runTransaction(async tx => {
    const [shopSnap, inviteSnap, memberSnap, emailSnap] = await Promise.all([
      tx.get(shopRef), tx.get(inviteRef), tx.get(memberRef), tx.get(emailIndexRef)
    ]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!inviteSnap.exists) fail('not-found', 'دعوت‌نامه پیدا نشد.');
    const invite = inviteSnap.data();
    if (invite.email !== actor.email || invite.status !== 'pending' ||
        !(invite.expiresAt instanceof Timestamp) || invite.expiresAt.toMillis() <= Date.now()) {
      fail('permission-denied', 'دعوت‌نامه منقضی یا متعلق به این حساب نیست.');
    }
    if (memberSnap.exists || emailSnap.exists) fail('already-exists', 'این حساب قبلاً عضو فروشگاه شده است.');
    const memberAudit = auditRef(shopId);
    const inviteAudit = auditRef(shopId);
    const memberOperationId = crypto.randomUUID();
    const inviteOperationId = crypto.randomUUID();
    const member = {
      uid: actor.uid, email: actor.email, role: 'member', status: 'active',
      permissions: validatePermissions(invite.permissions),
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      createdBy: actor.uid, invitedBy: invite.invitedBy,
      revision: 1, operationId: memberOperationId, lastAuditId: memberAudit.id
    };
    const inviteAfter = {
      ...invite, status: 'accepted', acceptedBy: actor.uid,
      acceptedAt: FieldValue.serverTimestamp(), revision: Number(invite.revision || 1) + 1,
      operationId: inviteOperationId, lastAuditId: inviteAudit.id
    };
    tx.create(memberRef, member);
    tx.create(emailIndexRef, { uid: actor.uid, email: actor.email });
    tx.update(inviteRef, {
      status: inviteAfter.status, acceptedBy: inviteAfter.acceptedBy, acceptedAt: inviteAfter.acceptedAt,
      revision: inviteAfter.revision, operationId: inviteOperationId, lastAuditId: inviteAudit.id
    });
    tx.create(memberAudit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: actor.uid, operation: 'member_joined',
      before: null, after: member, operationId: memberOperationId
    }));
    tx.create(inviteAudit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: inviteId, operation: 'invite_accepted',
      before: invite, after: inviteAfter, operationId: inviteOperationId
    }));
  });
  return { accepted: true };
});

exports.updateMemberAccess = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const targetUid = cleanText(request.data?.targetUid, 128);
  if (!shopId || !targetUid || targetUid === actor.uid) fail('invalid-argument', 'عضو هدف معتبر نیست؛ تغییر مجوز خود مجاز نیست.');
  const change = request.data?.change;
  if (!change || typeof change !== 'object' || Array.isArray(change)) fail('invalid-argument', 'تغییرات معتبر نیست.');
  const memberRef = db.doc(`shops/${shopId}/members/${targetUid}`);
  await db.runTransaction(async tx => {
    const actorRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const shopRef = db.doc(`shops/${shopId}`);
    const [actorSnap, targetSnap, shopSnap] = await Promise.all([tx.get(actorRef), tx.get(memberRef), tx.get(shopRef)]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!actorSnap.exists || actorSnap.data().status !== 'active') fail('permission-denied', 'عضویت فعال لازم است.');
    if (!targetSnap.exists) fail('not-found', 'عضو پیدا نشد.');
    const actorPerms = actorSnap.data().permissions || {};
    const before = targetSnap.data();
    if (before.role === 'owner') fail('permission-denied', 'مالک فروشگاه قابل تغییر نیست.');
    const after = { ...before, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid };
    let changed = false;
    if (change.permissions !== undefined) {
      if (actorPerms['members.update_permissions'] !== true) fail('permission-denied', 'اجازه تغییر مجوزها را ندارید.');
      after.permissions = validatePermissions(change.permissions);
      if (!canGrantPermissions(actorPerms, after.permissions)) {
        fail('permission-denied', 'نمی‌توانید مجوزی بالاتر از دسترسی خودتان اعطا کنید.');
      }
      changed = JSON.stringify(after.permissions) !== JSON.stringify(before.permissions || {});
    }
    if (change.role !== undefined) {
      if (actorPerms['members.update_role'] !== true || !['admin', 'member'].includes(change.role)) {
        fail('permission-denied', 'تغییر نقش مجاز نیست.');
      }
      if (after.role !== change.role) changed = true;
      after.role = change.role;
    }
    if (change.status !== undefined) {
      if (actorPerms['members.suspend'] !== true || !['active', 'suspended'].includes(change.status)) {
        fail('permission-denied', 'تغییر وضعیت مجاز نیست.');
      }
      if (after.status !== change.status) changed = true;
      after.status = change.status;
    }
    if (!changed) fail('invalid-argument', 'هیچ تغییر معتبری ارسال نشده است.');
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    after.revision = Number(before.revision || 1) + 1;
    after.operationId = operationId;
    after.lastAuditId = audit.id;
    tx.update(memberRef, after);
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: targetUid, operation: 'member_access_changed',
      before, after, operationId
    }));
  });
  return { updated: true };
});

exports.registerDevice = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const deviceKey = cleanText(request.data?.deviceKey, 128);
  const appVersion = cleanText(request.data?.appVersion, 32);
  if (!shopId || deviceKey.length < 16) fail('invalid-argument', 'شناسه نصب معتبر نیست.');
  const result = await db.runTransaction(async tx => {
    const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const [shopSnap, memberSnap] = await Promise.all([tx.get(db.doc(`shops/${shopId}`)), tx.get(memberRef)]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' || memberSnap.data().permissions?.['devices.register'] !== true) {
      fail('permission-denied', 'اجازه ثبت دستگاه را ندارید.');
    }
    const refs = DEVICE_SLOTS.map(id => db.doc(`shops/${shopId}/deviceSlots/${id}`));
    const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
    if (snaps.some(s => s.exists && s.data().deviceKey === deviceKey)) {
      const existing = snaps.find(s => s.exists && s.data().deviceKey === deviceKey);
      if (existing.data().uid !== actor.uid || existing.data().status !== 'active') fail('permission-denied', 'این دستگاه قبلاً به حساب دیگری متصل شده است.');
      return { slotId: existing.id, alreadyRegistered: true };
    }
    const entitlement = assertShopEntitlement(shopSnap.data());
    const deviceLimit = Math.max(1, Math.min(DEVICE_SLOTS.length, Number(entitlement.deviceLimit) || 0));
    const index = snaps.slice(0, deviceLimit).findIndex(s => !s.exists || s.data().status !== 'active');
    if (index < 0) fail('resource-exhausted', `ظرفیت ${deviceLimit} دستگاه اشتراک تکمیل است.`);
    const slotId = DEVICE_SLOTS[index];
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const deviceRecord = {
      uid: actor.uid, deviceKey, appVersion, status: 'active',
      registeredAt: FieldValue.serverTimestamp(), lastSeenAt: FieldValue.serverTimestamp(),
      revision: 1, operationId, lastAuditId: audit.id
    };
    tx.set(refs[index], deviceRecord);
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: slotId, operation: 'device_registered',
      before: null, after: deviceRecord, operationId
    }));
    return { slotId, alreadyRegistered: false };
  });
  return result;
});

exports.heartbeatDevice = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const slotId = cleanText(request.data?.slotId, 32);
  const deviceKey = cleanText(request.data?.deviceKey, 128);
  if (!DEVICE_SLOTS.includes(slotId) || deviceKey.length < 16) fail('invalid-argument', 'دستگاه معتبر نیست.');
  const ref = db.doc(`shops/${shopId}/deviceSlots/${slotId}`);
  await db.runTransaction(async tx => {
    const [shopSnap, memberSnap] = await Promise.all([
      tx.get(db.doc(`shops/${shopId}`)), tx.get(db.doc(`shops/${shopId}/members/${actor.uid}`))
    ]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' || memberSnap.data().permissions?.['devices.heartbeat'] !== true) {
      fail('permission-denied', 'اجازه ثبت وضعیت دستگاه را ندارید.');
    }
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().uid !== actor.uid || snap.data().deviceKey !== deviceKey || snap.data().status !== 'active') {
      fail('permission-denied', 'این دستگاه فعال نیست یا به حساب شما تعلق ندارد.');
    }
    tx.update(ref, { lastSeenAt: FieldValue.serverTimestamp(), appVersion: cleanText(request.data?.appVersion, 32) });
  });
  return { updated: true };
});

exports.revokeDevice = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const slotId = cleanText(request.data?.slotId, 32);
  if (!DEVICE_SLOTS.includes(slotId)) fail('invalid-argument', 'شناسه دستگاه معتبر نیست.');
  const ref = db.doc(`shops/${shopId}/deviceSlots/${slotId}`);
  await db.runTransaction(async tx => {
    const [shopSnap, memberSnap] = await Promise.all([
      tx.get(db.doc(`shops/${shopId}`)), tx.get(db.doc(`shops/${shopId}/members/${actor.uid}`))
    ]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' || memberSnap.data().permissions?.['devices.revoke'] !== true) {
      fail('permission-denied', 'اجازه لغو دستگاه را ندارید.');
    }
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().status !== 'active') fail('not-found', 'دستگاه فعال پیدا نشد.');
    const before = snap.data();
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    const after = {
      ...before, status: 'revoked', revokedAt: FieldValue.serverTimestamp(), revokedBy: actor.uid,
      revision: Number(before.revision || 1) + 1, operationId, lastAuditId: audit.id
    };
    tx.update(ref, {
      status: after.status, revokedAt: after.revokedAt, revokedBy: after.revokedBy,
      revision: after.revision, operationId, lastAuditId: audit.id
    });
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: slotId, operation: 'device_revoked',
      before, after, operationId
    }));
  });
  return { revoked: true };
});


const FINANCIAL_RECORD_TYPES = new Set(['transaction', 'expense', 'cash_entry', 'tombstone', 'journal', 'stock_movement', 'settlement', 'account']);

function validateFinancialPayload(type, payload) {
  if (!FINANCIAL_RECORD_TYPES.has(type) || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('invalid-argument', 'نوع یا محتوای سند مالی معتبر نیست.');
  }
  const allowed = {
    transaction: ['id', 'kind', 'direction', 'date', 'time', 'name', 'phone', 'type', 'weight', 'carat', 'price', 'total', 'note', 'numberRate', 'nationalId', 'cardNumber', 'sheba', 'buyExtra', 'assayNo', 'lab', 'assayCarat', 'beforeWeight', 'afterWeight', 'base', 'wage', 'profit', 'tax', 'wagePercent', 'profitPercent', 'taxPercent', 'paidAmount', 'remainingAmount', 'paymentStatus', 'paymentHistory', 'invoice', 'count', 'unit', 'editedAt'],
    expense: ['id', 'category', 'amount', 'date', 'time', 'payer', 'method', 'note', 'editedAt'],
    cash_entry: ['id', 'direction', 'amount', 'note', 'date', 'time'],
    tombstone: ['targetRecordId', 'targetType', 'deletedAt', 'before'],
    journal: ['id', 'currency', 'debit', 'credit', 'lines', 'sourceId', 'reversalOf', 'entryDate', 'memo', 'kind', 'operation', 'reason', 'createdAt'],
    stock_movement: ['kind', 'quantityMilli', 'unit', 'currencyType', 'sourceId', 'reason', 'entryDate', 'id', 'operation', 'reversalOf', 'createdAt'],
    settlement: ['transactionId', 'amount', 'direction', 'method', 'date', 'note'],
    account: ['accountCode', 'name', 'normalSide', 'active']
  }[type];
  if (Object.keys(payload).some(key => !allowed.includes(key))) {
    fail('invalid-argument', 'فیلد ناشناخته در سند مالی وجود دارد.');
  }
  const data = { ...payload };
  if (type === 'transaction') {
    if (!['sale', 'buy', 'molten', 'currency'].includes(data.kind) ||
        !Number.isSafeInteger(data.total) || data.total <= 0 ||
        typeof data.date !== 'string' || data.date.length > 32 ||
        (data.direction !== undefined && !['sale', 'buy'].includes(data.direction)) ||
        (data.paidAmount !== undefined && (!Number.isSafeInteger(data.paidAmount) || data.paidAmount < 0 || data.paidAmount > data.total)) ||
        (data.editedAt !== undefined && (typeof data.editedAt !== 'string' || data.editedAt.length > 40)) ||
        (data.id === undefined || !['string', 'number'].includes(typeof data.id))) {
      fail('invalid-argument', 'اطلاعات معامله معتبر نیست.');
    }
  } else if (type === 'expense') {
    if ((data.id === undefined || !['string', 'number'].includes(typeof data.id)) ||
        !cleanText(data.category, 120) || !Number.isSafeInteger(data.amount) || data.amount <= 0 ||
        typeof data.date !== 'string' || data.date.length > 32 ||
        (data.editedAt !== undefined && (typeof data.editedAt !== 'string' || data.editedAt.length > 40))) {
      fail('invalid-argument', 'اطلاعات هزینه معتبر نیست.');
    }
  } else if (type === 'cash_entry') {
    if ((data.id === undefined || !['string', 'number'].includes(typeof data.id)) ||
        !['in', 'out'].includes(data.direction) || !Number.isSafeInteger(data.amount) || data.amount <= 0 ||
        typeof data.date !== 'string' || data.date.length > 32) {
      fail('invalid-argument', 'اطلاعات صندوق معتبر نیست.');
    }
  } else if (type === 'tombstone') {
    if (!/^(tx|expense|cash|journal|stock)-[A-Za-z0-9_-]{1,128}$/.test(data.targetRecordId) ||
        !['transaction', 'expense'].includes(data.targetType) ||
        typeof data.deletedAt !== 'string' || data.deletedAt.length > 40 ||
        !data.before || typeof data.before !== 'object' || Array.isArray(data.before)) {
      fail('invalid-argument', 'سند حذف‌شده معتبر نیست.');
    }
  } else if (type === 'journal') {
    if (data.currency !== 'IRR_TOMAN' || !Number.isSafeInteger(data.debit) ||
        !Number.isSafeInteger(data.credit) || data.debit <= 0 || data.debit !== data.credit ||
        !Array.isArray(data.lines) || data.lines.length < 2 || data.lines.length > 100) {
      fail('invalid-argument', 'سند حسابداری باید با تومان صحیح و بدهکار/بستانکار برابر ثبت شود.');
    }
    let debit = 0;
    let credit = 0;
    for (const line of data.lines) {
      if (!line || typeof line !== 'object' || Array.isArray(line) ||
          typeof line.accountCode !== 'string' || !line.accountCode.trim() ||
          !Number.isSafeInteger(line.debit) || !Number.isSafeInteger(line.credit) ||
          line.debit < 0 || line.credit < 0 || ((line.debit > 0) === (line.credit > 0))) {
        fail('invalid-argument', 'ردیف سند حسابداری معتبر نیست.');
      }
      debit += line.debit;
      credit += line.credit;
      if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) {
        fail('invalid-argument', 'جمع سند از محدوده عددی امن خارج است.');
      }
    }
    if (debit !== data.debit || credit !== data.credit || debit !== credit) {
      fail('invalid-argument', 'جمع ردیف‌های سند با جمع بدهکار و بستانکار برابر نیست.');
    }
  } else if (type === 'stock_movement') {
    if (!Number.isSafeInteger(data.quantityMilli) || data.quantityMilli === 0 ||
        !['mg_18k_equivalent', 'currency_milli'].includes(data.unit) ||
        (data.unit === 'currency_milli' && !cleanText(data.currencyType, 80))) {
      fail('invalid-argument', 'گردش موجودی معتبر نیست.');
    }
  } else if (type === 'settlement') {
    if (!cleanText(data.transactionId, 128) || !Number.isSafeInteger(data.amount) ||
        data.amount <= 0 || !['in', 'out'].includes(data.direction)) {
      fail('invalid-argument', 'اطلاعات تسویه معتبر نیست.');
    }
  } else if (type === 'account') {
    if (!cleanText(data.accountCode, 80) || !cleanText(data.name, 120) ||
        !['debit', 'credit'].includes(data.normalSide) ||
        (data.active !== undefined && typeof data.active !== 'boolean')) {
      fail('invalid-argument', 'تعریف حساب معتبر نیست.');
    }
  }
  if (JSON.stringify(data).length > 100000) fail('invalid-argument', 'حجم سند مالی بیش از حد مجاز است.');
  return data;
}


function marketBucketId(contribution) {
  return crypto.createHash('sha256').update(`${contribution.period}|${contribution.kind}|${contribution.direction}`).digest('hex');
}
function marketMetrics(contribution, sign) {
  const prefix = contribution.direction === 'sale' ? 'sale' : 'buy';
  return { count: sign, amountToman: sign * contribution.amountToman,
    [`${prefix}Count`]: sign, [`${prefix}AmountToman`]: sign * contribution.amountToman };
}
function addMarketMetrics(target, contribution, sign) {
  for (const [key, value] of Object.entries(marketMetrics(contribution, sign))) target[key] = (target[key] || 0) + value;
}

async function applyMarketRecordChange(tx, shopId, recordId, before, after, enabled) {
  let previous = marketInsights.deriveMarketContribution({ recordId, record: before, enabled: enabled && before?.type === 'transaction' });
  const next = marketInsights.deriveMarketContribution({ recordId, record: after, enabled: enabled && after?.type === 'transaction' });
  let previousId = previous ? marketBucketId(previous) : null;
  const nextId = next ? marketBucketId(next) : null;
  const initialIds = [...new Set([previousId, nextId].filter(Boolean))];
  const refs = new Map(initialIds.map(id => [id, {
    shop: db.doc(`shops/${shopId}/marketInsightsBuckets/${id}`),
    global: db.doc(`marketInsightBuckets/${id}`)
  }]));
  const snapshots = new Map();
  for (const [id, pair] of refs) {
    const [shopSnap, globalSnap] = await Promise.all([tx.get(pair.shop), tx.get(pair.global)]);
    snapshots.set(id, { shop: shopSnap, global: globalSnap });
  }
  // Existing transactions predate participation. Only subtract a previous
  // contribution if this shop's private bucket proves it was already counted.
  if (previous && !snapshots.get(previousId)?.shop.exists) {
    previous = null;
    previousId = null;
  }
  const ids = [...new Set([previousId, nextId].filter(Boolean))];
  if (!ids.length) return;
  const deltas = new Map(ids.map(id => [id, { count: 0, amountToman: 0, saleCount: 0, saleAmountToman: 0, buyCount: 0, buyAmountToman: 0 }]));
  if (previous) addMarketMetrics(deltas.get(previousId), previous, -1);
  if (next) addMarketMetrics(deltas.get(nextId), next, 1);
  for (const id of ids) {
    const pair = refs.get(id), snapshot = snapshots.get(id), delta = deltas.get(id);
    const oldShopCount = snapshot.shop.exists ? Number(snapshot.shop.data().count || 0) : 0;
    const newShopCount = oldShopCount + delta.count;
    if (newShopCount < 0) fail('internal', 'آمار مشارکت فروشگاه ناسازگار است.');
    const shopOld = snapshot.shop.exists ? snapshot.shop.data() : {};
    const global = snapshot.global.exists ? snapshot.global.data() : {};
    const source = nextId === id ? next : previous;
    const shopPatch = {
      period: source.period, kind: source.kind, direction: source.direction,
      count: newShopCount, amountToman: Number(shopOld.amountToman || 0) + delta.amountToman,
      saleCount: Number(shopOld.saleCount || 0) + delta.saleCount,
      saleAmountToman: Number(shopOld.saleAmountToman || 0) + delta.saleAmountToman,
      buyCount: Number(shopOld.buyCount || 0) + delta.buyCount,
      buyAmountToman: Number(shopOld.buyAmountToman || 0) + delta.buyAmountToman,
      updatedAt: FieldValue.serverTimestamp()
    };
    if (newShopCount === 0) tx.delete(pair.shop);
    else tx.set(pair.shop, shopPatch);
    const distinctDelta = oldShopCount === 0 && newShopCount > 0 ? 1 : oldShopCount > 0 && newShopCount === 0 ? -1 : 0;
    const globalPatch = {
      period: source.period, kind: source.kind, direction: source.direction,
      count: Number(global.count || 0) + delta.count,
      amountToman: Number(global.amountToman || 0) + delta.amountToman,
      saleCount: Number(global.saleCount || 0) + delta.saleCount,
      saleAmountToman: Number(global.saleAmountToman || 0) + delta.saleAmountToman,
      buyCount: Number(global.buyCount || 0) + delta.buyCount,
      buyAmountToman: Number(global.buyAmountToman || 0) + delta.buyAmountToman,
      distinctShopCount: Number(global.distinctShopCount || 0) + distinctDelta,
      updatedAt: FieldValue.serverTimestamp()
    };
    if (globalPatch.count < 0 || globalPatch.distinctShopCount < 0) fail('internal', 'تجمیع آمار بازار ناسازگار است.');
    tx.set(pair.global, globalPatch);
  }
}

exports.saveFinancialRecord = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  const recordId = cleanText(request.data?.recordId, 128) || crypto.randomUUID();
  const recordType = cleanText(request.data?.recordType, 40);
  const operationId = cleanText(request.data?.operationId, 128);
  const expectedRevision = request.data?.expectedRevision;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(shopId) || !/^[A-Za-z0-9_-]{1,128}$/.test(recordId) ||
      !/^[A-Za-z0-9_-]{8,128}$/.test(operationId)) {
    fail('invalid-argument', 'شناسه فروشگاه، سند یا عملیات معتبر نیست.');
  }
  if (expectedRevision !== undefined &&
      (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
    fail('invalid-argument', 'نسخه مورد انتظار معتبر نیست.');
  }
  const data = validateFinancialPayload(recordType, request.data?.payload);
  const recordRef = db.doc(`shops/${shopId}/records/${recordId}`);
  const receiptRef = db.doc(`shops/${shopId}/operationReceipts/${operationId}`);
  const result = await db.runTransaction(async tx => {
    const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
    const [shopSnap, memberSnap, receiptSnap, recordSnap] = await Promise.all([
      tx.get(db.doc(`shops/${shopId}`)), tx.get(memberRef), tx.get(receiptRef), tx.get(recordRef)
    ]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') fail('not-found', 'فروشگاه فعال پیدا نشد.');
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active') fail('permission-denied', 'عضویت فعال لازم است.');
    const permissions = memberSnap.data().permissions || {};
    if (permissions['accounting.post'] !== true) fail('permission-denied', 'اجازه ثبت اسناد حسابداری را ندارید.');
    if (receiptSnap.exists) {
      const receipt = receiptSnap.data();
      if (receipt.actorUid !== actor.uid || receipt.entityId !== recordId) {
        fail('already-exists', 'شناسه عملیات قبلاً برای سند دیگری استفاده شده است.');
      }
      return { recordId, revision: receipt.revision, duplicate: true };
    }
    const before = recordSnap.exists ? recordSnap.data() : null;
    const operation = before ? 'update' : 'create';
    if (!before && permissions['records.create'] === false) fail('permission-denied', 'اجازه ایجاد سند را ندارید.');
    if (before && permissions['records.update'] !== true) fail('permission-denied', 'اجازه ویرایش سند را ندارید.');
    if (before && before.type !== recordType) fail('failed-precondition', 'نوع سند قابل تغییر نیست.');
    if (before && expectedRevision !== before.revision) fail('failed-precondition', 'سند توسط کاربر دیگری تغییر کرده است؛ ابتدا نسخه تازه را دریافت کنید.');
    if (!before && expectedRevision !== undefined && expectedRevision !== 0) {
      fail('failed-precondition', 'سند وجود ندارد یا نسخه مورد انتظار تغییر کرده است.');
    }
    const revision = Number(before?.revision || 0) + 1;
    const audit = auditRef(shopId);
    const after = {
      ...(before || {}), shopId, type: recordType, data,
      createdBy: before?.createdBy || actor.uid,
      createdAt: before?.createdAt || FieldValue.serverTimestamp(),
      updatedBy: actor.uid, updatedAt: FieldValue.serverTimestamp(),
      revision, operationId, lastAuditId: audit.id
    };
    await applyMarketRecordChange(tx, shopId, recordId, before, after, shopSnap.data().marketInsights?.enabled === true);
    if (before) tx.update(recordRef, after);
    else tx.create(recordRef, after);

    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: recordId, operation,
      before, after, operationId
    }));
    tx.create(receiptRef, {
      shopId, operationId, actorUid: actor.uid, entityId: recordId,
      revision, operation, createdAt: FieldValue.serverTimestamp()
    });
    return { recordId, revision, duplicate: false };
  });
  return result;
});

exports.__test = { validatePermissions, canGrantPermissions, validateFinancialPayload, validateMarketInsightsConsent, ...marketInsights, DEVICE_SLOTS, KNOWN_PERMISSIONS };


exports.getShopSubscription = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  if (!shopId) fail('invalid-argument', 'شناسه فروشگاه معتبر نیست.');
  const [shopSnap, memberSnap] = await Promise.all([
    db.doc(`shops/${shopId}`).get(),
    db.doc(`shops/${shopId}/members/${actor.uid}`).get()
  ]);
  if (!shopSnap.exists || !memberSnap.exists || memberSnap.data().status !== 'active' ||
      memberSnap.data().permissions?.['subscription.read'] !== true) {
    fail('permission-denied', 'اجازه مشاهده وضعیت اشتراک را ندارید.');
  }
  const sub = shopSnap.data().subscription || null;
  const active = !!sub && sub.status === 'active' && (
    (sub.plan === 'lifetime' && sub.expiresAt === null) ||
    (sub.plan !== 'lifetime' && sub.expiresAt instanceof Timestamp && sub.expiresAt.toMillis() > Date.now())
  );
  return {
    plan: sub?.plan || 'unconfigured',
    status: active ? 'active' : (['suspended', 'revoked'].includes(sub?.status) ? sub.status : 'expired'),
    startedAt: sub?.startedAt?.toMillis?.() || null,
    expiresAt: sub?.expiresAt?.toMillis?.() || null,
    deviceLimit: Number.isSafeInteger(sub?.deviceLimit) ? sub.deviceLimit : 0,
    revision: Number(sub?.revision || 0)
  };
});

exports.setShopSubscription = onCall(async (request) => {
  const actor = requireAuth(request);
  if (request.auth?.token?.platformAdmin !== true) {
    fail('permission-denied', 'این عملیات فقط برای مدیر پلتفرم مجاز است.');
  }
  const shopId = cleanText(request.data?.shopId, 128);
  const plan = cleanText(request.data?.plan, 24);
  const status = cleanText(request.data?.status, 16);
  const durationDays = request.data?.durationDays;
  const reason = cleanText(request.data?.reason, 300);
  if (!shopId || !Object.hasOwn(COMMERCIAL_PLANS, plan) ||
      !['active', 'suspended', 'revoked'].includes(status) || reason.length < 5 ||
      (durationDays !== undefined && (!Number.isSafeInteger(durationDays) || durationDays < 1 || durationDays > 3650 || plan === 'lifetime'))) {
    fail('invalid-argument', 'اطلاعات اشتراک معتبر نیست.');
  }
  const shopRef = db.doc(`shops/${shopId}`);
  await db.runTransaction(async tx => {
    const shopSnap = await tx.get(shopRef);
    if (!shopSnap.exists) fail('not-found', 'فروشگاه پیدا نشد.');
    const before = shopSnap.data().subscription || null;
    const now = Date.now();
    const days = durationDays ?? COMMERCIAL_PLANS[plan].days;
    const expiresAt = status === 'active' && days !== null
      ? Timestamp.fromMillis(now + days * 86400000) : null;
    const after = {
      plan, status, startedAt: Timestamp.fromMillis(now), expiresAt,
      deviceLimit: COMMERCIAL_PLANS[plan].deviceLimit,
      revision: Number(before?.revision || 0) + 1,
      changedBy: actor.uid, changedAt: Timestamp.fromMillis(now), reason
    };
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    tx.update(shopRef, { subscription: after, updatedAt: FieldValue.serverTimestamp() });
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email,
      entityId: shopId, operation: 'subscription_' + status,
      before, after, operationId
    }));
  });
  return { updated: true, plan, status };
});


function marketCountBand(value) {
  const count = Math.max(0, Math.floor(Number(value) || 0));
  if (count < 10) return 'کمتر از ۱۰';
  if (count < 50) return '۱۰ تا ۴۹';
  if (count < 100) return '۵۰ تا ۹۹';
  return `${Math.floor(count / 100) * 100}+`;
}
function marketAmountBand(value) {
  const amount = Math.max(0, Number(value) || 0);
  if (amount < 100000000) return 'کمتر از ۱۰۰ میلیون تومان';
  if (amount < 1000000000) return `${Math.floor(amount / 100000000) * 100} تا ${Math.floor(amount / 100000000) * 100 + 99} میلیون تومان`;
  return `${Math.floor(amount / 1000000000)} میلیارد تومان به بالا`;
}

exports.setMarketInsightsParticipation = onCall(async (request) => {
  const actor = requireAuth(request);
  const shopId = cleanText(request.data?.shopId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(shopId)) {
    fail('invalid-argument', 'شناسه فروشگاه معتبر نیست.');
  }
  const consent = validateMarketInsightsConsent(request.data?.enabled, request.data?.consentVersion);
  const shopRef = db.doc(`shops/${shopId}`);
  const memberRef = db.doc(`shops/${shopId}/members/${actor.uid}`);
  await db.runTransaction(async tx => {
    const [shopSnap, memberSnap] = await Promise.all([tx.get(shopRef), tx.get(memberRef)]);
    if (!shopSnap.exists || shopSnap.data().status !== 'active') {
      fail('not-found', 'فروشگاه فعال پیدا نشد.');
    }
    assertShopEntitlement(shopSnap.data());
    if (!memberSnap.exists || memberSnap.data().status !== 'active' ||
        memberSnap.data().role !== 'owner' || shopSnap.data().ownerUid !== actor.uid) {
      fail('permission-denied', 'فقط مالک اصلی فروشگاه می‌تواند مشارکت در تحلیل بازار را تغییر دهد.');
    }
    const before = shopSnap.data().marketInsights || {
      enabled: false, consentVersion: null, updatedAt: null, updatedBy: null
    };
    const after = {
      enabled: consent.enabled,
      consentVersion: consent.consentVersion,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actor.uid
    };
    const audit = auditRef(shopId);
    const operationId = crypto.randomUUID();
    tx.update(shopRef, {
      marketInsights: after,
      updatedAt: FieldValue.serverTimestamp(),
      revision: Number(shopSnap.data().revision || 1) + 1,
      operationId,
      lastAuditId: audit.id
    });
    tx.create(audit, auditData({
      shopId, actorUid: actor.uid, actorEmail: actor.email, entityId: shopId,
      operation: consent.enabled ? 'market_insights_opt_in' : 'market_insights_opt_out',
      before, after, operationId
    }));
  });
  return { enabled: consent.enabled, consentVersion: consent.consentVersion };
});
