import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeAmazonGmailCandidate, parseEml } from '../packages/platform/importers/index.mjs';
import { qualifiesForAutomaticAmazonOrderObservation } from '../packages/modules/purchases/repository.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const fixturePaths = process.argv.length > 2
  ? process.argv.slice(2).map((path) => resolve(root, path))
  : [
      resolve(root, 'tests/fixtures/amazon-automation-evaluation.json'),
      resolve(root, 'tests/fixtures/amazon-email-template-expansion-v1.json'),
    ];
const fixtureSets = await Promise.all(fixturePaths.map(async (path) => JSON.parse(await readFile(path, 'utf8'))));
for (const fixtureSet of fixtureSets) {
  if (fixtureSet.dataClass !== 'synthetic' || fixtureSet.sourceCoverage !== 'unknown' || !Array.isArray(fixtureSet.cases)) {
    throw new TypeError('amazon_measurement_requires_synthetic_fixtures_with_unknown_source_coverage');
  }
}
const examples = fixtureSets.flatMap((fixtureSet) => fixtureSet.cases.map((example) => ({
  ...example,
  fixtureSet: fixtureSet.fixtureSet,
})));

function valueAt(value, path) {
  return path.split('.').reduce((current, key) => current === null || current === undefined ? undefined : current[key], value);
}

function equal(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function percent(numerator, denominator) {
  return denominator === 0 ? null : Number((numerator / denominator).toFixed(4));
}

const ORDER_RECORD_FIELDS = [
  'sourceOrderId', 'merchantOrderId', 'orderDate', 'orderTotalMinor', 'currency', 'merchant',
  'purchaser', 'seller', 'paymentReference', 'carrierTrackingReference', 'retailerAccount', 'sourceCoverage',
];
const ITEM_RECORD_FIELDS = [
  'sourceLineId', 'sourceLineOrdinal', 'itemName', 'seller', 'fulfillmentMethod', 'condition', 'variant',
  'sku', 'asin', 'amountMinor', 'lineTotal', 'currency', 'sourceQuantity', 'unitOrdinal', 'deliveryDate',
  'returnDeadline', 'returnEligibility', 'eligibleReturnMethods', 'dropOffEligibility',
];

function factPopulation(facts) {
  const output = { fieldCount: facts.length, valuePresentFieldCount: 0, unverifiedValueFieldCount: 0,
    confirmedValueFieldCount: 0, staleValueFieldCount: 0, unknownFieldCount: 0, disputedFieldCount: 0,
    invalidOrMissingStatusFieldCount: 0 };
  for (const fact of facts) {
    const hasValue = fact && typeof fact === 'object' && Object.hasOwn(fact, 'value') &&
      fact.value !== null && fact.value !== undefined && !(typeof fact.value === 'string' && !fact.value.trim());
    if (hasValue) output.valuePresentFieldCount += 1;
    if (fact?.status === 'unverified' && hasValue) output.unverifiedValueFieldCount += 1;
    else if (fact?.status === 'confirmed' && hasValue) output.confirmedValueFieldCount += 1;
    else if (fact?.status === 'stale') output.staleValueFieldCount += 1;
    else if (fact?.status === 'unknown') output.unknownFieldCount += 1;
    else if (fact?.status === 'disputed') output.disputedFieldCount += 1;
    else if (!['unverified', 'confirmed'].includes(fact?.status) || !hasValue) output.invalidOrMissingStatusFieldCount += 1;
  }
  return output;
}

function automaticRecordFieldPopulation(order) {
  const orderFacts = ORDER_RECORD_FIELDS.map((field) => order?.payload?.[field]);
  const itemRows = Array.isArray(order?.items) ? order.items : [];
  const itemFacts = itemRows.flatMap((item) => ITEM_RECORD_FIELDS.map((field) => item?.payload?.[field]));
  const orderPopulation = factPopulation(orderFacts);
  const itemPopulation = factPopulation(itemFacts);
  const totals = {};
  for (const key of ['fieldCount', 'valuePresentFieldCount', 'unverifiedValueFieldCount', 'confirmedValueFieldCount',
    'staleValueFieldCount', 'unknownFieldCount', 'disputedFieldCount', 'invalidOrMissingStatusFieldCount']) {
    totals[key] = orderPopulation[key] + itemPopulation[key];
  }
  return {
    schemaFieldCounts: { order: ORDER_RECORD_FIELDS.length, item: ITEM_RECORD_FIELDS.length },
    order: orderPopulation,
    itemUnits: itemRows.length,
    items: itemPopulation,
    total: totals,
    valuePopulationRate: percent(totals.valuePresentFieldCount, totals.fieldCount),
  };
}

async function evaluateCase(example) {
  const bytes = Buffer.from(example.eml, 'utf8');
  const contentSha256 = createHash('sha256').update(bytes).digest('hex');
  const preview = await parseEml({
    bytes,
    source: {
      sourceId: 'owner-1:synthetic-mailbox',
      evidenceId: `synthetic-message-${example.id}`,
      capturedAt: '2026-12-01T12:00:00.000Z',
    },
  }, { authorizedSource: 'owner-authorized-gmail-readonly' });
  const observation = preview.observations[0];
  const candidateNames = ['amazonOrderCandidate', 'amazonEventCandidate', 'returnReceiptCandidate'];
  const detectedCandidate = candidateNames.find((name) => observation[name]) ?? null;
  const candidateCorrect = detectedCandidate === example.expectedCandidate;
  let correctFacts = 0;
  let wrongFacts = 0;
  let missingFacts = 0;
  let correctReasons = 0;
  let reasonMismatches = 0;
  const discrepancies = [];
  for (const [path, expected] of Object.entries(example.expectedFacts)) {
    const actual = valueAt(observation, path);
    if (equal(actual, expected)) {
      if (expected !== null) correctFacts += 1;
    } else {
      if (actual === null || actual === undefined) missingFacts += 1;
      else wrongFacts += 1;
      discrepancies.push({ field: path, expected, actual: actual ?? null });
    }
  }
  const expectedReasonCount = Object.keys(example.expectedReasons ?? {}).length;
  for (const [path, expected] of Object.entries(example.expectedReasons ?? {})) {
    const actual = valueAt(observation, path);
    if (actual === expected) correctReasons += 1;
    else {
      reasonMismatches += 1;
      discrepancies.push({ field: path, expected, actual: actual ?? null });
    }
  }

  let normalization = { eligible: false, automaticObservationEligible: false, reason: null, itemUnits: 0, recordFieldPopulation: null };
  if (detectedCandidate === 'amazonOrderCandidate') {
    const candidate = observation.amazonOrderCandidate;
    normalization.itemUnits = Array.isArray(candidate.items?.value)
      ? candidate.items.value.reduce((sum, item) => sum + (Number.isSafeInteger(item.quantity?.value) && item.quantity.value > 0 ? item.quantity.value : 1), 0)
      : 0;
    try {
      const evidenceId = `synthetic-artifact-${example.id}`;
      const normalized = normalizeAmazonGmailCandidate(preview, {
        sourceId: 'owner-1:synthetic-mailbox',
        evidenceId,
        contentSha256,
        capturedAt: '2026-12-01T12:00:00.000Z',
      });
      normalization = {
        ...normalization,
        eligible: true,
        recordFieldPopulation: automaticRecordFieldPopulation(normalized.orders[0]),
        automaticObservationEligible: qualifiesForAutomaticAmazonOrderObservation({
          automaticSourceKind: 'gmail_amazon_order_confirmation_v1',
          normalizedObservations: normalized.normalizedObservations,
          orders: normalized.orders,
          sourceArtifactId: evidenceId,
          sourceSha256: contentSha256,
        }),
      };
    } catch (error) {
      normalization = { ...normalization, reason: typeof error?.code === 'string' ? error.code : 'normalization_failed' };
    }
  }
  const replay = await parseEml({
    bytes: Buffer.from(bytes),
    source: {
      sourceId: 'owner-1:synthetic-mailbox',
      evidenceId: `synthetic-message-${example.id}`,
      capturedAt: '2026-12-01T12:00:00.000Z',
    },
  }, { authorizedSource: 'owner-authorized-gmail-readonly' });
  const deterministicReplay = equal(observation, replay.observations[0]);
  const ownerConfirmations = normalization.eligible && !normalization.automaticObservationEligible ? 1 : 0;
  const itemDispositionDecisions = normalization.eligible ? normalization.itemUnits : 0;
  const explicitFactCount = Object.values(example.expectedFacts).filter((value) => value !== null).length;
  const event = observation.amazonEventCandidate;
  const receipt = observation.returnReceiptCandidate;
  const eventException = example.workflow === 'lifecycle' && (() => {
    if (event) return event.eventType.value === null || event.orderReference.value === null ||
      (event.eventDate.value === null && !(event.eventType.value === 'return' &&
        (event.returnAuthorizedOn.value !== null || event.returnCompletionDeadline.value !== null))) ||
      (['delivery', 'return'].includes(event.eventType.value) && event.itemReference?.value === null) ||
      event.matchedEventTypes.length > 1 || (event.eventType.value === 'refund' && event.refundAmount.value === null);
    if (receipt) return receipt.orderReference.value === null || receipt.receiptTimestamp.value === null ||
      receipt.trackingIdentifier.value === null || receipt.carrier.value === null;
    return true;
  })();
  const caseException = example.workflow === 'order'
    ? !normalization.automaticObservationEligible
    : example.workflow === 'lifecycle' ? eventException : detectedCandidate !== null;
  return {
    fixtureSet: example.fixtureSet,
    id: example.id,
    template: example.template,
    workflow: example.workflow,
    expectedCandidate: example.expectedCandidate,
    detectedCandidate,
    candidateCorrect,
    explicitFactCount,
    extractedCorrectFacts: correctFacts,
    incorrectFacts: wrongFacts,
    missingFacts,
    expectedReasonCount,
    matchedExpectedReasons: correctReasons,
    reasonMismatches,
    precision: percent(correctFacts, correctFacts + wrongFacts),
    fieldCompleteness: percent(correctFacts, explicitFactCount),
    normalizableAsReview: normalization.eligible,
    autoPersistEligible: normalization.automaticObservationEligible,
    declaredAutoPersistEligibility: typeof example.automaticOrderPersistence === 'boolean'
      ? example.automaticOrderPersistence : null,
    declaredEligibilityMatches: typeof example.automaticOrderPersistence === 'boolean'
      ? example.automaticOrderPersistence === normalization.automaticObservationEligible : null,
    autoPersistBlockReason: normalization.reason ?? (normalization.eligible && !normalization.automaticObservationEligible
      ? 'incomplete_or_conflicting_critical_facts' : null),
    estimatedOwnerOrderConfirmations: ownerConfirmations,
    knownItemDispositionDecisions: itemDispositionDecisions,
    recordFieldPopulation: normalization.recordFieldPopulation,
    exceptionRequired: caseException,
    deterministicReplay,
    discrepancies,
  };
}

const results = [];
for (const example of examples) results.push(await evaluateCase(example));

const templateRows = [...new Set(results.map((row) => row.template))].map((template) => {
  const rows = results.filter((row) => row.template === template);
  const populationRows = rows.map((row) => row.recordFieldPopulation).filter(Boolean);
  const populationTotals = populationRows.reduce((sum, population) => {
    sum.fieldCount += population.total.fieldCount;
    sum.valuePresentFieldCount += population.total.valuePresentFieldCount;
    sum.unverifiedValueFieldCount += population.total.unverifiedValueFieldCount;
    sum.unknownFieldCount += population.total.unknownFieldCount;
    sum.staleValueFieldCount += population.total.staleValueFieldCount;
    sum.disputedFieldCount += population.total.disputedFieldCount;
    sum.itemUnits += population.itemUnits;
    return sum;
  }, { fieldCount: 0, valuePresentFieldCount: 0, unverifiedValueFieldCount: 0, unknownFieldCount: 0, staleValueFieldCount: 0, disputedFieldCount: 0, itemUnits: 0 });
  const automaticRows = rows.filter((row) => row.autoPersistEligible && row.recordFieldPopulation);
  const automaticPopulation = automaticRows.reduce((sum, row) => {
    sum.fieldCount += row.recordFieldPopulation.total.fieldCount;
    sum.valuePresentFieldCount += row.recordFieldPopulation.total.valuePresentFieldCount;
    sum.itemUnits += row.recordFieldPopulation.itemUnits;
    return sum;
  }, { fieldCount: 0, valuePresentFieldCount: 0, itemUnits: 0 });
  const correct = rows.reduce((sum, row) => sum + row.extractedCorrectFacts, 0);
  const wrong = rows.reduce((sum, row) => sum + row.incorrectFacts, 0);
  const expected = rows.reduce((sum, row) => sum + row.explicitFactCount, 0);
  return {
    template,
    cases: rows.length,
    candidateRate: percent(rows.filter((row) => row.candidateCorrect && row.detectedCandidate).length, rows.length),
    extractionPrecision: percent(correct, correct + wrong),
    explicitFieldCompleteness: percent(correct, expected),
    automaticPersistEligibility: percent(rows.filter((row) => row.autoPersistEligible).length, rows.filter((row) => row.workflow === 'order').length),
    observedRecordFieldPopulation: populationTotals.fieldCount ? {
      rate: percent(populationTotals.valuePresentFieldCount, populationTotals.fieldCount),
      valuePresentFields: populationTotals.valuePresentFieldCount,
      totalFields: populationTotals.fieldCount,
      itemUnits: populationTotals.itemUnits,
      unverifiedValueFields: populationTotals.unverifiedValueFieldCount,
      unknownFields: populationTotals.unknownFieldCount,
      staleValueFields: populationTotals.staleValueFieldCount,
      disputedFields: populationTotals.disputedFieldCount,
    } : null,
    automaticRecordPopulationEligibility: {
      eligibleOrderCount: automaticRows.length,
      itemUnitCount: automaticPopulation.itemUnits,
      fieldValueRate: percent(automaticPopulation.valuePresentFieldCount, automaticPopulation.fieldCount),
      populatedFields: automaticPopulation.valuePresentFieldCount,
      totalFields: automaticPopulation.fieldCount,
    },
    exceptionRate: percent(rows.filter((row) => row.exceptionRequired).length, rows.length),
    orderExceptionRate: percent(rows.filter((row) => row.exceptionRequired && row.workflow === 'order').length, rows.filter((row) => row.workflow === 'order').length),
    estimatedOwnerOrderConfirmations: rows.reduce((sum, row) => sum + row.estimatedOwnerOrderConfirmations, 0),
    knownItemDispositionDecisions: rows.reduce((sum, row) => sum + row.knownItemDispositionDecisions, 0),
    expectedReasonAccuracy: percent(rows.reduce((sum, row) => sum + row.matchedExpectedReasons, 0), rows.reduce((sum, row) => sum + row.expectedReasonCount, 0)),
  };
});

const orderRows = results.filter((row) => row.workflow === 'order');
const normalizedOrderRows = results.filter((row) => row.recordFieldPopulation);
const autoEligibleRows = normalizedOrderRows.filter((row) => row.autoPersistEligible);
const expectedFactCount = results.reduce((sum, row) => sum + row.explicitFactCount, 0);
const correctFactCount = results.reduce((sum, row) => sum + row.extractedCorrectFacts, 0);
const wrongFactCount = results.reduce((sum, row) => sum + row.incorrectFacts, 0);
const expectedReasonCount = results.reduce((sum, row) => sum + row.expectedReasonCount, 0);
const matchedExpectedReasonCount = results.reduce((sum, row) => sum + row.matchedExpectedReasons, 0);
const trueCandidateCount = results.filter((row) => row.expectedCandidate !== null && row.candidateCorrect && row.detectedCandidate !== null).length;
const predictedCandidateCount = results.filter((row) => row.detectedCandidate !== null).length;
const report = {
  fixtureSets: fixtureSets.map(({ fixtureSet, dataClass, sourceCoverage }) => ({ fixtureSet, dataClass, sourceCoverage })),
  evaluatedAt: 'deterministic-fixture-time:2026-12-01T12:00:00.000Z',
  scope: 'Parser and normalization measurement only. Eligibility is not persistence. This does not exercise mailbox authorization, malware scanning, SQLite commit, live provider coverage, or household correctness.',
  overall: {
    caseCount: results.length,
    orderCaseCount: orderRows.length,
    candidateClassificationAccuracy: percent(results.filter((row) => row.candidateCorrect).length, results.length),
    supportedCandidateRecall: percent(trueCandidateCount, results.filter((row) => row.expectedCandidate !== null).length),
    candidatePrecision: percent(trueCandidateCount, predictedCandidateCount),
    falsePositiveCandidateCount: results.filter((row) => row.expectedCandidate === null && row.detectedCandidate !== null).length,
    falseNegativeCandidateCount: results.filter((row) => row.expectedCandidate !== null && row.detectedCandidate !== row.expectedCandidate).length,
    extractionPrecision: percent(correctFactCount, correctFactCount + wrongFactCount),
    explicitFieldCompleteness: percent(correctFactCount, expectedFactCount),
    expectedReasonAccuracy: percent(matchedExpectedReasonCount, expectedReasonCount),
    autoPersistEligibleOrders: orderRows.filter((row) => row.autoPersistEligible).length,
    autoPersistEligibilityRate: percent(orderRows.filter((row) => row.autoPersistEligible).length, orderRows.length),
    normalizedOrderCount: normalizedOrderRows.length,
    autoPersistEligibleOrderCount: autoEligibleRows.length,
    autoPersistEligibleItemUnitCount: autoEligibleRows.reduce((sum, row) => sum + row.recordFieldPopulation.itemUnits, 0),
    normalizedRecordFieldPopulation: (() => {
      const total = normalizedOrderRows.reduce((sum, row) => {
        sum.fieldCount += row.recordFieldPopulation.total.fieldCount;
        sum.valuePresentFieldCount += row.recordFieldPopulation.total.valuePresentFieldCount;
        sum.unverifiedValueFieldCount += row.recordFieldPopulation.total.unverifiedValueFieldCount;
        sum.unknownFieldCount += row.recordFieldPopulation.total.unknownFieldCount;
        sum.staleValueFieldCount += row.recordFieldPopulation.total.staleValueFieldCount;
        sum.itemUnits += row.recordFieldPopulation.itemUnits;
        return sum;
      }, { fieldCount: 0, valuePresentFieldCount: 0, unverifiedValueFieldCount: 0, unknownFieldCount: 0, staleValueFieldCount: 0, itemUnits: 0 });
      return { ...total, valuePopulationRate: percent(total.valuePresentFieldCount, total.fieldCount) };
    })(),
    autoPersistEligibleRecordFieldPopulation: (() => {
      const total = autoEligibleRows.reduce((sum, row) => {
        sum.fieldCount += row.recordFieldPopulation.total.fieldCount;
        sum.valuePresentFieldCount += row.recordFieldPopulation.total.valuePresentFieldCount;
        sum.unverifiedValueFieldCount += row.recordFieldPopulation.total.unverifiedValueFieldCount;
        sum.unknownFieldCount += row.recordFieldPopulation.total.unknownFieldCount;
        sum.staleValueFieldCount += row.recordFieldPopulation.total.staleValueFieldCount;
        sum.itemUnits += row.recordFieldPopulation.itemUnits;
        return sum;
      }, { fieldCount: 0, valuePresentFieldCount: 0, unverifiedValueFieldCount: 0, unknownFieldCount: 0, staleValueFieldCount: 0, itemUnits: 0 });
      return { ...total, valuePopulationRate: percent(total.valuePresentFieldCount, total.fieldCount) };
    })(),
    exceptionCases: orderRows.filter((row) => row.exceptionRequired).length,
    orderExceptionRate: percent(orderRows.filter((row) => row.exceptionRequired).length, orderRows.length),
    caseExceptionCount: results.filter((row) => row.exceptionRequired).length,
    caseExceptionRate: percent(results.filter((row) => row.exceptionRequired).length, results.length),
    estimatedOwnerOrderConfirmations: results.reduce((sum, row) => sum + row.estimatedOwnerOrderConfirmations, 0),
    knownItemDispositionDecisions: results.reduce((sum, row) => sum + row.knownItemDispositionDecisions, 0),
    parserDeterministicReplayRate: percent(results.filter((row) => row.deterministicReplay).length, results.length),
    persistedDuplicateRate: null,
    persistedDuplicateMetricEvidence: 'tests/purchases/repository.test.mjs and tests/platform/gmail-oauth.test.mjs exercise idempotent repository/source replay separately',
  },
  byTemplate: templateRows,
  cases: results,
  interpretation: [
    'Synthetic fixtures measure supported label patterns only; they are not a sample of the owner’s mailbox and do not establish Amazon account coverage.',
    'Automatic-observation eligibility uses the exact purchase repository policy: exact sourced order identity, named item units, quantity/ordinal completeness, and current evidence provenance. Order date and monetary tuples may remain explicitly unknown; when line prices are present, unit arithmetic must reconcile and priced lines must use one currency. Stale, disputed, partial-monetary, or conflicting facts remain exceptions.',
    'Eligible observations meet the repository policy inputs for the automatic order path; this parser-only report does not claim a SQLite commit. A separate 26-message Gmail worker fixture test verifies pending-review and event persistence plus replay deduplication, still using synthetic data. No canonical payment, refund, eligibility, return method, or merchant action is created; the owner still chooses each item outcome.',
    'Record-field population counts nonempty values in the declared 12 order fields and 19 item fields for each normalized item unit. It measures value presence, not truth, applicability, source coverage, or owner effort; all sourced values remain unverified.',
    'Lifecycle facts are parser observations only. No return, refund, eligibility, drop-off, wallet, or merchant state is confirmed by these fixtures.',
  ],
  databasePersistenceEvidence: 'tests/platform/gmail-oauth.test.mjs runs all 26 synthetic messages through the Gmail worker with a synthetic provider client and SQLite/artifact path: 11 order-review candidates, 8 auto-observed orders, 21 captured event candidates, and 26/26 replay deduplication. This remains synthetic, not live mailbox coverage.',
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
