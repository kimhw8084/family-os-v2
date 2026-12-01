import test from 'node:test';
import assert from 'node:assert/strict';
import { createWalletRepository } from '../../packages/modules/wallet/persistence.mjs';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver } from '../../packages/platform/crypto/index.mjs';
import { NotFoundError } from '../../packages/platform/authz/index.mjs';
import { fixture, NOW } from '../platform/helpers.mjs';

test('0015: renewal reviews use owner-bound encrypted wallet records and remain invisible to another member', () => {
  const { db, principal, close } = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'renewal-test-v1', keys: { 'renewal-test-v1': Buffer.alloc(32, 0x74) } });
  const repository = createWalletRepository(db, createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) }));
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const recordRef = 'wallet-renewal-synthetic-001';
    const review = {
      id: recordRef,
      accountRef: 'wallet-card-synthetic-001',
      createdAt: NOW,
      annualFee: { status: 'confirmed', value: { minor: 9_500, currency: 'USD' }, provenance: null, ownerAsserted: true },
      realizedValue: { status: 'confirmed', value: { minor: 12_000, currency: 'USD' }, provenance: null, ownerAsserted: true },
      annualNetValue: { status: 'confirmed', value: { minor: 2_500, currency: 'USD' }, reason: 'synthetic exact oracle' },
      automatedAction: 'none',
      ownerReviewRequired: true,
    };
    const saved = repository.createWalletRecord(owner, {
      recordRef, recordType: 'renewal_review', schemaVersion: 1, status: 'active', data: review,
      clientActionId: 'renewal-create-synthetic-001', now: NOW,
    });
    assert.equal(saved.recordRef, recordRef);
    assert.equal(db.prepare('SELECT share_scope AS shareScope FROM entity_registry WHERE entity_ref = ?').get(recordRef).shareScope, 'private');
    assert.deepEqual(repository.readWalletRecord(owner, recordRef).data, review);
    assert.throws(() => repository.readWalletRecord(member, recordRef), NotFoundError);
    const stored = db.prepare('SELECT encrypted_payload_json AS payload FROM wallet_record_revisions WHERE record_ref = ?').get(recordRef);
    assert.doesNotMatch(stored.payload, /annualNetValue|2500|wallet-card-synthetic/);
  } finally {
    destroyKeyResolver(resolver);
    close();
  }
});
