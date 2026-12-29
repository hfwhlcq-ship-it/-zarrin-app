# Zarrin security test matrix

This matrix is required before connecting real shop data. It is not evidence that tests have passed.

## Tenant isolation
- [ ] Anonymous user cannot read or write any shop data.
- [ ] Verified user who is not a member cannot read/write shop, members, invites, records, devices or audit logs.
- [ ] Member of shop A cannot read/write any document under shop B.
- [ ] Suspended member is denied all shop operations.
- [ ] Guessing document IDs does not bypass membership checks.

## Custom permissions
- [ ] Member with records.read_all can query all permitted records.
- [ ] Member with records.read_all = false is denied shared record reads and queries.
- [ ] Member with records.create can create a record with correct actor/revision/audit.
- [ ] Member without records.create is denied even when calling Firestore directly.
- [ ] Member with records.update can update a record with next revision and matching audit.
- [ ] Member with records.soft_delete can soft-delete; member without it is denied.
- [ ] Restore requires records.restore.
- [ ] User cannot update their own membership permissions or role.
- [ ] User cannot grant permissions to themselves.
- [ ] Invitation acceptance is bound to the verified email; direct invite writes and permission escalation are denied.
- [ ] Member/invite administration requires explicit member permissions.
- [ ] Device read/register/heartbeat/revoke require their corresponding permissions.
- [ ] Audit logs are readable only with audit.read and cannot be updated/deleted.

## Audit integrity
- [ ] A record mutation without an audit document is denied.
- [ ] An audit document without a matching record mutation is denied.
- [ ] Actor UID, entity ID, revision and lastAuditId must match.
- [ ] Before/after snapshots match the actual pre/post record.
- [ ] Audit documents cannot be modified or deleted.
- [ ] Soft-delete and restore are distinguishable operations.

## Financial and sync safety
- [ ] Duplicate operation IDs do not create duplicate financial records.
- [ ] Concurrent updates produce a conflict rather than silent overwrite.
- [ ] Offline retry preserves original actor and idempotency key.
- [ ] Rejected operations remain recoverable and visible to the user.
- [ ] Journal debit and credit totals balance.
- [ ] Inventory movement references a source transaction.
- [ ] Backup restore preserves IDs, invoice numbers, balances and audit trail.

## Device and entitlement
- [ ] Exactly five device slots can be occupied by trusted atomic allocation.
- [ ] Sixth device registration is rejected atomically.
- [ ] Revoked device cannot continue cloud access.
- [ ] Direct client shop/member/invite/device administration writes are denied.
- [ ] Offline entitlement expires after the server-issued 30-day grace period.
- [ ] Client cannot write or extend entitlement documents.
- [ ] Platform admin actions are logged and do not grant default access to financial records.

## Test execution requirements
Current source includes Firestore rules tests and callable integration tests for these cases, but they have not yet been executed. Run them against the Firebase Emulator Suite using test identities and isolated fixtures. Do not use a production shop or real financial data. Record command, tool versions, test count, pass/fail and commit SHA. A green build alone is not a security test.
