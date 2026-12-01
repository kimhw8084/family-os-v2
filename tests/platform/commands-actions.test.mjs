import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, NOW } from './helpers.mjs';
import { registerEntity, getScopedEntity, ConflictError, NotFoundError } from '../../packages/platform/authz/index.mjs';
import { applyVersionedCommand } from '../../packages/platform/commands/index.mjs';
import { createAction, getAction, transitionAction } from '../../packages/platform/actions/index.mjs';

test('PL025, PL027, PL076: optimistic commands commit event, audit and replay receipt atomically', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    registerEntity(db, owner, { entityRef: 'wallet-card-command-01', moduleId: 'wallet', entityType: 'card_account', now: NOW });
    const input = {
      entityRef: 'wallet-card-command-01', expectedVersion: 1, clientActionId: 'client-action-0001',
      actionType: 'wallet.account_updated', eventType: 'wallet.account_changed', now: NOW,
      eventPayload: { status: 'active' },
    };
    const apply = (state) => applyVersionedCommand(db, owner, input, ({ db: tx }) => {
      tx.prepare(`UPDATE entity_registry SET status = ? WHERE entity_ref = ?`).run(state, input.entityRef);
      return { result: { state } };
    });
    const first = apply('active');
    const replay = apply('closed');
    assert.equal(first.version, 2);
    assert.equal(replay.replayed, true);
    assert.equal(replay.state, 'active');
    assert.equal(replay.eventId, first.eventId);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM event_outbox').get().count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM audit_events WHERE action = ?').get(input.actionType).count, 1);
    assert.equal(getScopedEntity(db, owner, input.entityRef).entity.version, 2);

    assert.throws(() => applyVersionedCommand(db, owner, { ...input, expectedVersion: 1, clientActionId: 'client-action-0002' }, () => ({ result: {} })), ConflictError);
    assert.throws(() => applyVersionedCommand(db, owner, { ...input, expectedVersion: 2, clientActionId: 'client-action-0003' }, () => ({ result: { password: 'never-persist' } })), /must not be persisted/);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM event_outbox').get().count, 1);
    assert.equal(getScopedEntity(db, owner, input.entityRef).entity.version, 2);
  } finally { close(); }
});

test('PL009, PL018, PL019, PL020, PL021, PL022: shared action metadata does not expose its private subject', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    registerEntity(db, owner, { entityRef: 'purchase-private-source-01', moduleId: 'purchases', entityType: 'purchase', now: NOW });
    registerEntity(db, owner, { entityRef: 'wallet-receipt-evidence-01', moduleId: 'wallet', entityType: 'receipt', now: NOW });
    const created = createAction(db, owner, {
      subjectRef: 'purchase-private-source-01', obligationKey: 'return-decision-order-001', kind: 'purchases.return_decision',
      assigneeUserId: member.userId, label: 'Review return options', priority: 2, sourceRef: 'purchase-private-source-01', confirmedShareTask: true, now: NOW,
    });
    const memberView = getAction(db, member, created.actionId);
    assert.equal(memberView.state, 'open');
    assert.equal(memberView.subjectRef, null);
    assert.equal(memberView.evidenceRef, null);
    assert.equal(memberView.assigneeUserId, member.userId);
    assert.throws(() => getScopedEntity(db, member, 'purchase-private-source-01'), NotFoundError);

    const accepted = transitionAction(db, member, created.actionId, { expectedVersion: 1, clientActionId: 'accept-action-0001', command: 'accept', now: NOW });
    assert.equal(accepted.state, 'acknowledged');
    const asserted = transitionAction(db, member, created.actionId, { expectedVersion: 2, clientActionId: 'complete-action-001', command: 'complete', now: NOW });
    assert.equal(asserted.state, 'human_asserted');
    assert.throws(() => transitionAction(db, owner, created.actionId, { expectedVersion: 2, clientActionId: 'verify-old-version-01', command: 'verify', evidenceRef: 'wallet-receipt-evidence-01', now: NOW }), ConflictError);
    const verified = transitionAction(db, owner, created.actionId, { expectedVersion: 3, clientActionId: 'verify-action-0001', command: 'verify', evidenceRef: 'wallet-receipt-evidence-01', now: NOW });
    assert.equal(verified.state, 'verified');
    assert.equal(getAction(db, owner, created.actionId).subjectRef, 'purchase-private-source-01');
    assert.equal(getAction(db, member, created.actionId).subjectRef, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_transitions WHERE action_id = ?').get(created.actionId).count, 4);
  } finally { close(); }
});

test('PL023, PL024: action transition history is append-only and material stale decisions conflict', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    registerEntity(db, owner, { entityRef: 'purchase-decision-source-001', moduleId: 'purchases', entityType: 'purchase', now: NOW });
    const action = createAction(db, owner, {
      subjectRef: 'purchase-decision-source-001', obligationKey: 'keep-return-conflict-0001', kind: 'purchases.keep_return',
      label: 'Decide whether to keep', now: NOW,
    });
    transitionAction(db, owner, action.actionId, { expectedVersion: 1, clientActionId: 'decision-action-0001', command: 'complete', now: NOW });
    assert.throws(() => transitionAction(db, owner, action.actionId, { expectedVersion: 1, clientActionId: 'decision-action-0002', command: 'dismiss', reasonCode: 'other', now: NOW }), ConflictError);
    const transitionId = db.prepare('SELECT transition_id FROM action_transitions WHERE action_id = ? LIMIT 1').get(action.actionId).transition_id;
    assert.throws(() => db.prepare('DELETE FROM action_transitions WHERE transition_id = ?').run(transitionId), /append-only/);
  } finally { close(); }
});
