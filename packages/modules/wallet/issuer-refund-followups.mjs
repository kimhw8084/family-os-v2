import { randomUUID } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const EVENT_KINDS = new Set(['contact_attempted', 'issuer_response_received', 'followup_scheduled']);
const CHANNELS = new Set(['phone', 'secure_message', 'web_portal', 'mail', 'branch', 'other']);
const FORBIDDEN_NOTE_CONTENT = /(?:\b(?:password|passcode|passphrase|pin|otp|one[-\s]?time(?:[-\s]?code)?|login[-\s]?(?:code|token)|verification[-\s]?(?:code|token)|security[-\s]?(?:code|token)|mfa[-\s]?(?:code|token)|authentication[-\s]?(?:code|token)|auth[-\s]?(?:code|token)|card number|account number|routing number|cvv|ssn)\b|\b(?:account|acct|card|member(?:ship)?|username|user\s*id|login)\s*(?:number|no\.?|id|ref(?:erence)?|code)?\s*[:#=-]\s*[A-Za-z0-9-]{4,}\b|https?:\/\/|\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b|\b\d{13,19}\b)/i;
const SAFE_CASE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]{0,79}$/;
const SAFE_NOTE = /^[^\u0000-\u001f<>]{1,300}$/;

function validDate(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

export function validateIssuerRefundFollowup(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some((key) => !['eventRef', 'clientActionId', 'eventDate', 'eventKind', 'channel', 'caseReference', 'summary', 'sourceEvidenceRef'].includes(key)) ||
      typeof input.eventRef !== 'string' || !UUID.test(input.eventRef) ||
      typeof input.clientActionId !== 'string' || !UUID.test(input.clientActionId) ||
      !validDate(input.eventDate) || !EVENT_KINDS.has(input.eventKind) || !CHANNELS.has(input.channel)) {
    throw new TypeError('Invalid issuer follow-up event');
  }
  const caseReference = input.caseReference === null || input.caseReference === '' ? null : input.caseReference;
  const sourceEvidenceRef = input.sourceEvidenceRef === null || input.sourceEvidenceRef === '' ? null : input.sourceEvidenceRef;
  if (caseReference !== null && (typeof caseReference !== 'string' || !SAFE_CASE_REFERENCE.test(caseReference) ||
      FORBIDDEN_NOTE_CONTENT.test(caseReference) || /^\d{4,12}$/.test(caseReference))) {
    throw new TypeError('Invalid issuer case reference');
  }
  if (typeof input.summary !== 'string' || input.summary.trim().length < 1 || input.summary.trim().length > 300 ||
      !SAFE_NOTE.test(input.summary.trim()) || FORBIDDEN_NOTE_CONTENT.test(input.summary)) {
    throw new TypeError('Invalid issuer follow-up note');
  }
  if (sourceEvidenceRef !== null && (typeof sourceEvidenceRef !== 'string' || !/^artifact:[0-9a-f-]{36}$/i.test(sourceEvidenceRef))) {
    throw new TypeError('Follow-up evidence must be a private artifact reference');
  }
  return Object.freeze({
    eventRef: input.eventRef,
    clientActionId: input.clientActionId,
    eventDate: input.eventDate,
    eventKind: input.eventKind,
    channel: input.channel,
    caseReference: caseReference?.trim() ?? null,
    summary: input.summary.trim(),
    sourceEvidenceRef,
  });
}

export function newIssuerRefundFollowupEventRef() {
  return randomUUID();
}

export function issuerRefundFollowupEncryptionContext({ householdId, ownerId, refundRecordRef, eventRef }) {
  if (![householdId, ownerId, refundRecordRef, eventRef].every((value) => typeof value === 'string' && value.length > 0)) {
    throw new TypeError('Issuer follow-up encryption scope is required');
  }
  return Object.freeze({
    purpose: 'wallet_issuer_refund_followup_v1',
    householdId,
    ownerId,
    recordRef: `issuer-refund-followup:${refundRecordRef}:${eventRef}`,
    schemaVersion: 1,
  });
}

export function issuerFollowupRequestMatches(existing, requested) {
  return existing?.eventDate === requested.eventDate && existing?.eventKind === requested.eventKind &&
    existing?.channel === requested.channel && (existing?.caseReference ?? null) === requested.caseReference &&
    existing?.summary === requested.summary && (existing?.sourceEvidenceRef ?? null) === requested.sourceEvidenceRef;
}
