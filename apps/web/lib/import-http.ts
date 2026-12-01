import { createHash, randomUUID } from "node:crypto";
import { createImportBatch } from "@platform/sources/index.mjs";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { UnauthorizedError, NotFoundError } from "@platform/authz/index.mjs";
import { ArtifactStoreError } from "@platform/artifacts/index.mjs";
import { scanWithClamAV } from "@platform/artifacts/clamav.mjs";
import { inspectOwnerOrderCsvIsolated, normalizeAmazonArchiveIsolated, normalizeOwnerOrderCsvIsolated, ParserProcessError } from "@platform/importers/process.mjs";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_UPLOAD_BYTES + 64 * 1024;

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

function sniffMime(bytes: Buffer): string | null {
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) return "application/zip";
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x06054b50) return "application/zip";
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.includes(0)) return null;
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.length, 8192))).replace(/^\uFEFF/, ""); }
  catch { return null; }
  const prefix = text.trimStart();
  if (/^(?:OFXHEADER:|<OFX\b)/i.test(prefix)) return "application/x-ofx";
  if (/^(?:From:|Received:|MIME-Version:|Content-Type:)/im.test(prefix) && /\r?\n\r?\n/.test(prefix)) return "message/rfc822";
  if (/^(?:\{|\[)/.test(prefix)) return "application/json";
  if (text.includes(",") || text.includes("\t")) return "text/csv";
  return "text/plain";
}

async function boundedBody(request: Request): Promise<Buffer | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_MULTIPART_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_MULTIPART_BYTES) {
      await reader.cancel();
      for (const chunk of chunks) chunk.fill(0);
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, size);
}

async function boundedRequestText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(size);
  let cursor = 0;
  for (const chunk of chunks) { joined.set(chunk, cursor); cursor += chunk.byteLength; }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(joined); } catch { return null; }
}

async function uploadForm(request: Request, body: Buffer): Promise<{ file: File; idempotencyKey: string } | null> {
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  const parsedRequest = new Request(request.url, { method: "POST", headers, body: Uint8Array.from(body).buffer });
  let form: FormData;
  try { form = await parsedRequest.formData(); } catch { return null; }
  const keys = [...form.keys()];
  if (keys.some((key) => !["file", "idempotencyKey"].includes(key)) || keys.filter((key) => key === "file").length !== 1) return null;
  const file = form.get("file");
  const rawKey = form.get("idempotencyKey");
  if (!(file instanceof File) || file.size < 1 || file.size > MAX_UPLOAD_BYTES) return null;
  const idempotencyKey = typeof rawKey === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(rawKey) ? rawKey : randomUUID();
  return { file, idempotencyKey };
}

export async function listImports(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const rows = runtime.db.prepare(`SELECT b.import_batch_id AS importBatchId, b.status, b.input_mime AS inputMime,
      b.input_size_bytes AS inputSizeBytes, b.created_at AS createdAt, a.artifact_id AS artifactId,
      a.malware_scan_status AS scanStatus, a.content_sha256 AS contentSha256,
      a.retention_state AS retentionState, ab.storage_state AS storageState
      FROM import_batches b JOIN entity_registry e ON e.entity_ref = b.entity_ref
      LEFT JOIN source_artifacts a ON a.artifact_id = (
        SELECT a2.artifact_id FROM source_artifacts a2
        JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = a2.entity_ref
        WHERE a2.import_batch_id = b.import_batch_id
          AND artifact_entity.owner_id = e.owner_id AND artifact_entity.deleted_at IS NULL
        ORDER BY a2.captured_at DESC, a2.artifact_id DESC LIMIT 1
      )
      LEFT JOIN encrypted_artifact_blobs ab ON ab.artifact_id = a.artifact_id
      WHERE b.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL AND b.source_account_id IS NULL
      ORDER BY b.created_at DESC, b.import_batch_id DESC LIMIT 100`).all(principal.householdId, principal.userId);
    return response(200, { imports: rows });
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "not_found" });
    return response(503, { error: "imports_unavailable" });
  }
}

export async function updateArtifactRetention(runtime: Runtime, request: Request, artifactId: string) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  let principal: ReturnType<typeof resolveSessionPrincipal>;
  try {
    const session = await getRouteSession(runtime, request);
    principal = resolveSessionPrincipal(runtime.db, session);
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "not_found" });
    return response(503, { error: "session_unavailable" });
  }
  try {
    const body = await boundedRequestText(request, 2048);
    if (body === null) return response(413, { error: "request_too_large" });
    const input = JSON.parse(body) as Record<string, unknown>;
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1 ||
        !["retain", "activate", "delete"].includes(String(input.action))) return response(400, { error: "invalid_retention_action" });
    const result = runtime.artifactStore.changeRetention(principal, artifactId, input.action as "retain" | "activate" | "delete");
    return response(200, result);
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "not_found" });
    if (error instanceof ArtifactStoreError || (error && typeof error === "object" && "code" in error)) {
      const code = (error as { code?: unknown }).code;
      if (code === "deleted_source_cannot_be_restored") return response(409, { error: code });
    }
    if (error instanceof SyntaxError || error instanceof TypeError) return response(400, { error: "invalid_retention_action" });
    return response(422, { error: "retention_update_failed" });
  }
}

export async function createImport(runtime: Runtime, request: Request) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) return response(415, { error: "multipart_required" });
  let principal: ReturnType<typeof resolveSessionPrincipal>;
  try {
    const session = await getRouteSession(runtime, request);
    principal = resolveSessionPrincipal(runtime.db, session);
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "not_found" });
    return response(503, { error: "session_unavailable" });
  }
  const requestBytes = await boundedBody(request);
  if (!requestBytes) return response(413, { error: "request_too_large" });
  try {
    const fields = await uploadForm(request, requestBytes);
    if (!fields) return response(400, { error: "invalid_import" });
    const bytes = Buffer.from(await fields.file.arrayBuffer());
    try {
      if (bytes.byteLength > MAX_UPLOAD_BYTES) return response(413, { error: "request_too_large" });
      const sniffedMimeType = sniffMime(bytes);
      if (!sniffedMimeType) return response(415, { error: "unsupported_content" });
      if (!['application/zip', 'text/csv'].includes(sniffedMimeType)) return response(415, { error: "unsupported_content" });
      const receivedAt = new Date().toISOString();
      const contentSha256 = createHash("sha256").update(bytes).digest("hex");
      const createBatch = createImportBatch as unknown as (db: Runtime["db"], actor: typeof principal, options: { idempotencyKey: string; contentSha256: string; inputMime: string; inputSizeBytes: number; parserId: string; parserVersion: string; now: string }) => { importBatchId: string; duplicate: boolean; status: string };
      const batch = createBatch(runtime.db, principal, {
        idempotencyKey: fields.idempotencyKey,
        contentSha256,
        inputMime: sniffedMimeType,
        inputSizeBytes: bytes.byteLength,
        parserId: sniffedMimeType === "application/zip" ? "amazon-shopping-history-archive" : "owner-file-import",
        parserVersion: sniffedMimeType === "application/zip" ? "1.0.0" : "1",
        now: receivedAt,
      });
      const stored = await runtime.artifactStore.store(principal, {
        bytes,
        importBatchId: batch.importBatchId,
        idempotencyKey: batch.importBatchId,
        sniffedMimeType,
        declaredMimeType: null,
        receivedAt,
        capturedAt: receivedAt,
        now: receivedAt,
      });
      let scan = null;
      if (stored.status === "pending_scan") scan = await runtime.artifactStore.scan(principal, stored.artifactId, (input: Buffer) => scanWithClamAV(input));
      return response(201, {
        importBatchId: batch.importBatchId,
        artifactId: stored.artifactId,
        duplicate: batch.duplicate || stored.duplicate,
        status: scan?.status ?? stored.status,
        scanDetailCode: scan?.detailCode ?? null,
        contentSha256,
        sourceCoverage: "unknown",
      });
    } finally { bytes.fill(0); }
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "not_found" });
    if (error instanceof RangeError) return response(413, { error: "request_too_large" });
    return response(422, { error: "import_rejected" });
  } finally { requestBytes.fill(0); }
}

export async function scanImport(runtime: Runtime, request: Request, batchId: string) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (new TextEncoder().encode(await request.text()).byteLength !== 0) return response(400, { error: "empty_body_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const row = runtime.db.prepare(`SELECT a.artifact_id AS artifactId, a.malware_scan_status AS scanStatus
      FROM import_batches b JOIN entity_registry e ON e.entity_ref = b.entity_ref
      JOIN source_artifacts a ON a.import_batch_id = b.import_batch_id
      WHERE b.import_batch_id = ? AND b.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL`)
      .get(batchId, principal.householdId, principal.userId) as { artifactId: string; scanStatus: string } | undefined;
    if (!row) return response(404, { error: "not_found" });
    if (!['pending', 'failed'].includes(row.scanStatus)) return response(409, { error: "scan_not_available" });
    const result = await runtime.artifactStore.scan(principal, row.artifactId, (input: Buffer) => scanWithClamAV(input));
    return response(200, { artifactId: row.artifactId, status: result.status, detailCode: result.detailCode, scannedAt: result.scannedAt });
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "not_found" });
    return response(422, { error: "scan_failed" });
  }
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 8192) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 8192) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export async function previewImport(runtime: Runtime, request: Request, batchId: string) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    if (!input || Object.keys(input).some((key) => !["mapping", "commit"].includes(key)) || (input.commit !== undefined && typeof input.commit !== "boolean")) return response(400, { error: "invalid_request" });
    const batch = runtime.db.prepare(`SELECT b.import_batch_id AS importBatchId, b.status, a.artifact_id AS artifactId,
      a.content_sha256 AS contentSha256, a.captured_at AS capturedAt, a.malware_scan_status AS scanStatus, a.mime_type AS mimeType
      FROM import_batches b JOIN entity_registry e ON e.entity_ref = b.entity_ref
      JOIN source_artifacts a ON a.import_batch_id = b.import_batch_id
      WHERE b.import_batch_id = ? AND b.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL`)
      .get(batchId, principal.householdId, principal.userId) as { importBatchId: string; status: string; artifactId: string; contentSha256: string; capturedAt: string; scanStatus: string; mimeType: string } | undefined;
    if (!batch) return response(404, { error: "not_found" });
    if (batch.scanStatus !== "clean") return response(409, { error: "artifact_not_scanned_clean", scanStatus: batch.scanStatus });
    if (batch.mimeType === "application/zip") {
      if (input.mapping !== undefined && (input.mapping === null || typeof input.mapping !== "object" || Array.isArray(input.mapping) || Object.keys(input.mapping as object).length !== 0)) {
        return response(400, { error: "amazon_archive_mapping_not_supported" });
      }
      const opened = await runtime.artifactStore.read(principal, batch.artifactId);
      try {
        const normalized = await normalizeAmazonArchiveIsolated(opened.bytes, {
          source: { evidenceId: batch.artifactId, contentSha256: batch.contentSha256, capturedAt: batch.capturedAt },
        });
        const commit = input.commit === true;
        if (commit) {
          const result = await runtime.purchaseRepository.createImportReview(principal, {
            importBatchId: batch.importBatchId,
            sourceArtifactId: batch.artifactId,
            normalizedObservations: normalized.normalizedObservations,
            orders: normalized.orders,
            now: new Date().toISOString(),
          });
          runtime.db.prepare(`UPDATE import_batches SET status = 'preview', parsed_count = ?, accepted_count = ?, exception_count = ?, updated_at = ?
            WHERE import_batch_id = ? AND status IN ('received', 'preview')`)
            .run(normalized.counts.units, 0, normalized.counts.unknownFacts, new Date().toISOString(), batch.importBatchId);
          return response(201, { review: result, counts: normalized.counts, preview: normalized.preview });
        }
        runtime.db.prepare(`UPDATE import_batches SET status = 'preview', parsed_count = ?, exception_count = ?, updated_at = ?
          WHERE import_batch_id = ? AND status IN ('received', 'preview')`)
          .run(normalized.counts.units, normalized.counts.unknownFacts, new Date().toISOString(), batch.importBatchId);
        return response(200, { ...normalized, orders: undefined, mappingRequired: false });
      } finally { opened.bytes.fill(0); }
    }
    if (batch.mimeType !== "text/csv") return response(415, { error: "order_csv_required" });
    const opened = await runtime.artifactStore.read(principal, batch.artifactId);
    try {
      const mapping = input.mapping;
      if (mapping === undefined || mapping === null || (typeof mapping === "object" && !Array.isArray(mapping) && Object.keys(mapping as object).length === 0)) {
        return response(200, { ...await inspectOwnerOrderCsvIsolated(opened.bytes), mappingRequired: true, sourceCoverage: "unknown" });
      }
      if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) return response(400, { error: "mapping_invalid" });
      const normalized = await normalizeOwnerOrderCsvIsolated(opened.bytes, {
        mapping,
        source: { evidenceId: batch.artifactId, contentSha256: batch.contentSha256, capturedAt: batch.capturedAt },
      });
      const commit = input.commit === true;
      if (input.commit !== undefined && typeof input.commit !== "boolean") return response(400, { error: "invalid_request" });
      if (commit) {
        const result = await runtime.purchaseRepository.createImportReview(principal, {
          importBatchId: batch.importBatchId,
          sourceArtifactId: batch.artifactId,
          normalizedObservations: normalized.normalizedObservations,
          orders: normalized.orders,
          now: new Date().toISOString(),
        });
        runtime.db.prepare(`UPDATE import_batches SET status = 'preview', parsed_count = ?, accepted_count = ?, exception_count = ?, updated_at = ?
          WHERE import_batch_id = ? AND status IN ('received', 'preview')`)
          .run(normalized.counts.units, 0, normalized.counts.unknownFacts, new Date().toISOString(), batch.importBatchId);
        return response(201, { review: result, counts: normalized.counts, preview: normalized.preview });
      }
      runtime.db.prepare(`UPDATE import_batches SET status = 'preview', parsed_count = ?, exception_count = ?, updated_at = ?
        WHERE import_batch_id = ? AND status IN ('received', 'preview')`)
        .run(normalized.counts.units, normalized.counts.unknownFacts, new Date().toISOString(), batch.importBatchId);
      return response(200, { ...normalized, orders: undefined, mappingRequired: false });
    } finally { opened.bytes.fill(0); }
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "not_found" });
    if (error instanceof ParserProcessError) return response(error.status, { error: error.code });
    if (error instanceof RangeError) return response(413, { error: "import_limit_exceeded" });
    return response(422, { error: "preview_rejected" });
  }
}
