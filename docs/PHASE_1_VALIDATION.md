# Phase 1 local validation

These commands run only local Firebase emulators. They do not deploy rules/functions, create a production project, attach billing, or trigger GitHub Actions.

## Firestore Security Rules

From the repository root:

```bash
cd tests/firestore
npm install
npm test
```

This runs the Firestore rules suite against project ID `demo-zarrin-rules`.

## Trusted callable operations

From the repository root:

```bash
cd functions
npm install
npm test
```

This starts local Auth, Firestore and Functions emulators using the root `firebase.json`, then runs:
- permission schema unit tests;
- shop creation and profile update;
- email-bound invitation creation, acceptance and revocation;
- member suspension and self-change denial;
- invitation permission-escalation denial;
- five-device allocation, sixth-device rejection, heartbeat and slot reuse after revocation.

The callable source is local-only. Do not deploy it: Firebase Functions deployment requires a billing-enabled plan and has not been approved.

## Required evidence before Phase 1 is marked complete

Record the exact Node, npm and Firebase CLI versions, emulator startup output, test counts, all pass/fail results, and the branch commit SHA. A syntax check is not a substitute for Emulator execution. Do not connect real shop records until all suites pass.
