# Platform administration runbook

## Scope and safety

This runbook applies to trusted operators of the Zarrin platform. Platform administration must not be performed from the Android client or a customer shop account. Never place service-account JSON, private keys, Firebase tokens or operator credentials in this repository, an APK, chat messages or client-side configuration.

## Grant or revoke a platform role

1. Confirm the target account's email is verified and belongs to the intended operator.
2. Obtain an approved ticket or change record. Use a reason of at least eight characters.
3. Run the script from a trusted workstation with least-privilege Firebase Admin credentials available through Application Default Credentials.
4. Set `PLATFORM_ADMIN_OPERATOR` to the responsible operator identity.
5. Authenticate with the approved Google Cloud identity (for example, `gcloud auth application-default login`) and verify the active project before changing claims.
6. Grant a role:

```sh
export PLATFORM_ADMIN_OPERATOR="operator-ticket-123"
node functions/scripts/platform-admin-claim.js --email=operator@example.com --role=support_agent --reason="approved ticket 123"
```

Supported roles are `support_agent`, `billing_admin`, and `platform_owner`. To revoke platform access:

```sh
node functions/scripts/platform-admin-claim.js --email=operator@example.com --reason="access ended ticket 123" --revoke
```

The example email and ticket are placeholders. The script writes a pending audit entry before claim mutation and records applied/failed outcome. The target user must refresh their ID token or sign in again for claim changes to take effect.

## Role boundaries

| Role | Shop overview | Account summary | Subscription changes | Device revoke/restore |
|---|---:|---:|---:|---:|
| support_agent | Redacted | Aggregate counts only | No | No |
| billing_admin | Yes | Aggregate + subscription metadata | Yes | No |
| platform_owner | Yes | Aggregate + subscription metadata | Yes | Yes |

No platform role receives customer financial records, contact details, shop audit payloads, device keys or member UIDs through these admin callables.

## Incident and recovery procedure

- For suspected account compromise, revoke the platform role using the trusted script, then require a fresh sign-in and review `platformAdminAudit`.
- For a compromised operator credential, disable/revoke the credential at the identity provider, rotate it using the organization's approved process, and re-check least-privilege IAM grants. Do not commit replacement credentials.
- Before restoring a revoked device, verify the shop request, subscription entitlement and device capacity. Record a meaningful reason; the callable writes a shop audit event.
- Before subscription suspension or revocation, confirm the customer account and ticket; record the reason. Verify the resulting state using the admin overview.
- Test role changes and recovery in a non-production Firebase project before production use.

## Release checklist

- [ ] Verify the Firebase project and environment before every privileged operation.
- [ ] Confirm operator approval and ticket reference.
- [ ] Confirm least-privilege IAM and credential rotation schedule.
- [ ] Review pending/failed entries in `platformAdminAudit`.
- [ ] Verify callable tests and Firestore rules before release.
- [ ] Do not deploy, build an APK or enable a payment provider without explicit release approval.
- [ ] Confirm that no platform role can read shop financial records or customer PII.
