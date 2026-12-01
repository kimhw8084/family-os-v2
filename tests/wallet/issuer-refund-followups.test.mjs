import test from 'node:test';
import assert from 'node:assert/strict';
import { createPayloadCryptor, PayloadOpenError } from '../../packages/platform/crypto/index.mjs';
import {
  issuerFollowupRequestMatches,
  issuerRefundFollowupEncryptionContext,
  validateIssuerRefundFollowup,
} from '../../packages/modules/wallet/issuer-refund-followups.mjs';

const eventRef = '8ba975ae-33b3-4a53-8da7-055df76f97a4';
const actionId = '1cf83d61-b22d-45e7-bf21-dbf1ab8f7eac';

function input(overrides = {}) {
  return {
    eventRef,
    clientActionId: actionId,
    eventDate: '2026-11-28',
    eventKind: 'contact_attempted',
    channel: 'phone',
    caseReference: 'CASE-4028',
    summary: 'Issuer confirmed the account is closed and is checking the refund route.',
    sourceEvidenceRef: null,
    ...overrides,
  };
}

test('T-PR139-01: issuer follow-up captures bounded owner-reported contact facts without resolving a refund', () => {
  assert.deepEqual(validateIssuerRefundFollowup(input()), input());
  assert.equal(validateIssuerRefundFollowup(input({ eventKind: 'issuer_response_received', channel: 'secure_message' })).eventKind, 'issuer_response_received');
  assert.equal(validateIssuerRefundFollowup(input({ eventKind: 'followup_scheduled', eventDate: '2026-12-02' })).eventDate, '2026-12-02');
  assert.equal(validateIssuerRefundFollowup(input({ sourceEvidenceRef: `artifact:${eventRef}` })).sourceEvidenceRef, `artifact:${eventRef}`);
});

test('T-PR139-02: malformed, overlong, credential-like, and unsupported event data is rejected', () => {
  assert.throws(() => validateIssuerRefundFollowup(input({ eventDate: '2026-02-30' })), /Invalid issuer follow-up/);
  assert.throws(() => validateIssuerRefundFollowup(input({ eventKind: 'resolved' })), /Invalid issuer follow-up/);
  assert.throws(() => validateIssuerRefundFollowup(input({ channel: 'email_password' })), /Invalid issuer follow-up/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'Login password is hunter2' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'Phone PIN is 1234' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'The agent sent a one-time code: 123456' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'Issuer gave me a login code: 123456' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'Account: 1234567890' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'Member ID: 9876543210' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'Verification code 938221' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'MFA token abcdef' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'Card number 4111111111111111' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ summary: 'Contact at owner@example.test' })), /Invalid issuer follow-up note/);
  assert.throws(() => validateIssuerRefundFollowup(input({ caseReference: '4111111111111111' })), /Invalid issuer case reference/);
  assert.throws(() => validateIssuerRefundFollowup(input({ caseReference: '938221' })), /Invalid issuer case reference/);
  assert.throws(() => validateIssuerRefundFollowup(input({ sourceEvidenceRef: 'https://issuer.example/case' })), /private artifact reference/);
  assert.throws(() => validateIssuerRefundFollowup({ ...input(), extra: 'unexpected' }), /Invalid issuer follow-up/);
});

test('T-PR139-03: event payload encryption is scoped to owner, refund, and event; idempotent replay compares all facts', () => {
  const context = issuerRefundFollowupEncryptionContext({ householdId: 'home:private', ownerId: 'owner:private', refundRecordRef: eventRef, eventRef: actionId });
  assert.equal(context.purpose, 'wallet_issuer_refund_followup_v1');
  assert.equal(context.recordRef, `issuer-refund-followup:${eventRef}:${actionId}`);
  assert.equal(context.schemaVersion, 1);
  assert.equal(issuerFollowupRequestMatches(input(), validateIssuerRefundFollowup(input())), true);
  assert.equal(issuerFollowupRequestMatches(input(), validateIssuerRefundFollowup(input({ summary: 'A changed note.' }))), false);
  assert.throws(() => issuerRefundFollowupEncryptionContext({ householdId: '', ownerId: 'owner', refundRecordRef: eventRef, eventRef: actionId }), /scope is required/);
  const cryptor = createPayloadCryptor({ activeKeyId: 'pr139-test-v1', resolveKey: () => Buffer.alloc(32, 0x62) });
  const envelope = cryptor.sealJson({ summary: 'Private synthetic note.' }, context);
  assert.deepEqual(cryptor.openJson(envelope, context), { summary: 'Private synthetic note.' });
  const otherEventContext = issuerRefundFollowupEncryptionContext({ householdId: context.householdId, ownerId: context.ownerId,
    refundRecordRef: eventRef, eventRef: 'e9c1627c-018c-4c9d-b544-743397bdc177' });
  assert.throws(() => cryptor.openJson(envelope, otherEventContext), PayloadOpenError);
});
