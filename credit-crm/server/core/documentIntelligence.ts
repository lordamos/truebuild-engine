import crypto from 'crypto';
import type {
  AutoFillArea,
  Client,
  ClientDocumentRecord,
  DocumentAutoFillPayload,
  DocumentCategoryType,
  DocumentConflict,
  DocumentFieldConfidence,
  MissingDocumentChecklistItem,
} from '../../shared/types/credit.js';
import { isGeneratedSeedEin } from '../../shared/einGenerator.js';
import {
  applyAutoFillToClient,
  type FileExtractionResult,
  type UploadFileInput,
} from './documentExtractor.js';
import {
  computeRetainUntil,
  encryptPayload,
  redactSensitiveText,
  sha256Hex,
} from './security.js';

export const CORE_DOCUMENT_CHECKLIST: ReadonlyArray<{
  key: DocumentCategoryType;
  label: string;
  required: boolean;
}> = [
  { key: 'CREDIT_REPORT', label: 'Tri-Bureau Credit Report (PDF / HTML / TXT)', required: true },
  { key: 'GOVERNMENT_ID', label: "Driver's License / Government Photo ID", required: true },
  { key: 'IRS_EIN_LETTER', label: 'IRS EIN Confirmation (CP 575 / 147C — If Applicable)', required: true },
  { key: 'BUSINESS_FORMATION', label: 'Company Articles / SOS Filing (If Applicable)', required: true },
  { key: 'BANK_STATEMENT', label: 'Business Bank Statements (If Applicable)', required: false },
  { key: 'UTILITY_OR_ADDRESS', label: 'Utility Bill / Proof of Address', required: false },
];

export function computeMissingDocumentChecklist(
  client?: Pick<
    Client,
    'documents' | 'ein' | 'creditProfile' | 'companyName' | 'businessProfile' | 'businessType' | 'hasCompany' | 'plan'
  > | null
): MissingDocumentChecklistItem[] {
  const docs = (client?.documents || []).filter((d) => !d.archived);
  const companyApplicable =
    client?.hasCompany === true ||
    Boolean(
      client?.hasCompany !== false &&
        (client?.companyName?.trim() ||
          client?.ein?.trim() ||
          client?.businessType?.trim() ||
          client?.businessProfile?.entityType ||
          client?.plan === 'B' ||
          docs.some((d) =>
            ['IRS_EIN_LETTER', 'BUSINESS_FORMATION', 'BANK_STATEMENT'].includes(
              String(d.category || '').toUpperCase()
            )
          ))
    );

  return CORE_DOCUMENT_CHECKLIST.map((spec) => {
    const matches = docs.filter((d) => {
      const cat = String(d.category || '').toUpperCase();
      if (cat === spec.key) return true;
      const fn = (d.fileName || '').toLowerCase();
      if (spec.key === 'IRS_EIN_LETTER' && /cp575|147c|ein|irs/.test(fn)) return true;
      if (spec.key === 'CREDIT_REPORT' && /report|identityiq|smartcredit|experian|equifax|transunion|credit/.test(fn)) return true;
      if (spec.key === 'GOVERNMENT_ID' && /license|passport|driver|photo.?id|\bid\b/.test(fn)) return true;
      if (spec.key === 'BUSINESS_FORMATION' && /article|formation|operating|sos|llc/.test(fn)) return true;
      if (spec.key === 'BANK_STATEMENT' && /bank|statement/.test(fn)) return true;
      if (spec.key === 'UTILITY_OR_ADDRESS' && /utility|lease|electric|water|address/.test(fn)) return true;
      return false;
    });

    const isCompanyDoc = spec.key === 'IRS_EIN_LETTER' || spec.key === 'BUSINESS_FORMATION';
    const present = matches.length > 0;
    let status: MissingDocumentChecklistItem['status'] = 'MISSING';
    if (present) {
      status = matches.every((m) => m.reviewStatus === 'VERIFIED') ? 'VERIFIED' : 'NEEDS_REVIEW';
    }
    return {
      key: spec.key,
      label: spec.label,
      required: isCompanyDoc ? companyApplicable : spec.required,
      present,
      status,
      documentIds: matches.map((m) => m.id),
      fileNames: matches.map((m) => m.fileName),
    };
  });
}

function buildFieldConfidences(
  fileName: string,
  extracted: DocumentAutoFillPayload
): Record<string, DocumentFieldConfidence> {
  const out: Record<string, DocumentFieldConfidence> = {};
  const isOcr = extracted.extractionMethod === 'AI_VISION';
  const isGovId = extracted.category === 'GOVERNMENT_ID';
  const baseHigh = isGovId ? 98 : isOcr ? 86 : 95;
  const baseMed = isGovId ? 95 : isOcr ? 76 : 84;

  const assign = (field: string, label: string, val: unknown, highMatch = true) => {
    if (val === undefined || val === null || String(val).trim() === '') return;
    const confidence = isGovId && ['firstName', 'lastName', 'dateOfBirth', 'address', 'city', 'state', 'zip'].includes(field)
      ? 98
      : highMatch
      ? baseHigh
      : baseMed;
    const tier: 'HIGH' | 'MEDIUM' | 'LOW' = confidence >= 85 ? 'HIGH' : confidence >= 65 ? 'MEDIUM' : 'LOW';
    out[field] = {
      field,
      label,
      value: String(val),
      confidence,
      tier,
      sourceFileName: fileName,
    };
  };

  assign('firstName', 'First Name', extracted.identity.firstName, true);
  assign('lastName', 'Last Name', extracted.identity.lastName, true);
  assign('dateOfBirth', 'Date of Birth', extracted.identity.dateOfBirth, true);
  assign('ssnLast4', 'SSN Last 4', extracted.identity.ssnLast4, true);
  assign('email', 'Email Address', extracted.identity.email, true);
  assign('phone', 'Phone Number', extracted.identity.phone, true);
  assign('address', 'Street Address', extracted.identity.address, isGovId);
  assign('city', 'City', extracted.identity.city, isGovId);
  assign('state', 'State', extracted.identity.state, true);
  assign('zip', 'ZIP Code', extracted.identity.zip, true);

  assign('companyName', 'Company Legal Name', extracted.business.companyName, true);
  assign('ein', 'Federal EIN', extracted.business.ein, extracted.category === 'IRS_EIN_LETTER');
  assign('formationState', 'Formation State', extracted.business.formationState, false);
  assign('currentNaicsCode', 'NAICS Code', extracted.business.currentNaicsCode, true);

  assign('equifaxScore', 'Equifax Score', extracted.creditProfile.scores?.equifax, true);
  assign('experianScore', 'Experian Score', extracted.creditProfile.scores?.experian, true);
  assign('transunionScore', 'TransUnion Score', extracted.creditProfile.scores?.transunion, true);
  assign('monitoringProvider', 'Monitoring Provider', extracted.serviceConnections.monitoringProvider, true);

  return out;
}

function detectDocumentConflicts(
  fileName: string,
  extracted: DocumentAutoFillPayload,
  existingClient?: Client | null,
  priorFileValues?: Map<string, { value: string; source: string }>
): DocumentConflict[] {
  const conflicts: DocumentConflict[] = [];
  const pushIfConflict = (
    field: string,
    label: string,
    existingRaw: string | number | undefined,
    incomingRaw: string | number | undefined,
    existingSource: string,
    severity: 'HIGH' | 'MEDIUM' = 'MEDIUM'
  ) => {
    const eVal = String(existingRaw ?? '').trim();
    const iVal = String(incomingRaw ?? '').trim();
    if (!eVal || !iVal) return;
    if (eVal.toLowerCase() === iVal.toLowerCase()) return;
    conflicts.push({
      field,
      label,
      existingValue: eVal,
      incomingValue: iVal,
      existingSource,
      incomingSource: fileName,
      severity,
      resolved: false,
    });
  };

  if (existingClient) {
    const srcLabel = (f: string) => existingClient.fieldSources?.[f]?.fileName || 'Existing Client Dossier';
    pushIfConflict('ein', 'Federal EIN', existingClient.ein, extracted.business.ein, srcLabel('ein'), 'HIGH');
    pushIfConflict('companyName', 'Company Legal Name', existingClient.companyName, extracted.business.companyName, srcLabel('companyName'), 'MEDIUM');
    pushIfConflict('firstName', 'First Name', existingClient.firstName, extracted.identity.firstName, srcLabel('firstName'), 'MEDIUM');
    pushIfConflict('lastName', 'Last Name', existingClient.lastName, extracted.identity.lastName, srcLabel('lastName'), 'HIGH');
    pushIfConflict('email', 'Email Address', existingClient.email, extracted.identity.email, srcLabel('email'), 'MEDIUM');
    pushIfConflict('ssnLast4', 'SSN Last 4', existingClient.ssnLast4, extracted.identity.ssnLast4 || extracted.creditProfile.personalInfoOnReport?.ssnLast4, srcLabel('ssnLast4'), 'HIGH');

    const verifiedClientName = [existingClient.firstName, existingClient.lastName].filter(Boolean).join(' ').trim();
    const reportName = extracted.creditProfile.personalInfoOnReport?.fullName?.trim();
    if (
      verifiedClientName &&
      reportName &&
      verifiedClientName.toLowerCase() !== reportName.toLowerCase() &&
      !conflicts.some((c) => c.field === 'fullName' && c.incomingValue === reportName)
    ) {
      conflicts.push({
        field: 'fullName',
        label: 'Legal Name vs Report Name Variant',
        existingValue: verifiedClientName,
        incomingValue: reportName,
        existingSource: srcLabel('firstName'),
        incomingSource: fileName,
        severity: 'HIGH',
        resolved: false,
      });
    }
  }

  if (priorFileValues) {
    const checkBatch = (field: string, label: string, incomingVal: string | number | undefined, severity: 'HIGH' | 'MEDIUM' = 'MEDIUM') => {
      const iVal = String(incomingVal ?? '').trim();
      if (!iVal) return;
      const prev = priorFileValues.get(field);
      if (prev && prev.value.toLowerCase() !== iVal.toLowerCase()) {
        if (!conflicts.some((c) => c.field === field && c.existingSource === prev.source)) {
          conflicts.push({
            field,
            label,
            existingValue: prev.value,
            incomingValue: iVal,
            existingSource: prev.source,
            incomingSource: fileName,
            severity,
            resolved: false,
          });
        }
      } else if (!prev) {
        priorFileValues.set(field, { value: iVal, source: fileName });
      }
    };
    checkBatch('ein', 'Federal EIN', extracted.business.ein, 'HIGH');
    checkBatch('companyName', 'Company Legal Name', extracted.business.companyName, 'MEDIUM');
    checkBatch('lastName', 'Last Name', extracted.identity.lastName, 'HIGH');
  }

  return conflicts;
}

export interface EnrichedAutoFillBatchResponse {
  merged: DocumentAutoFillPayload;
  files: ClientDocumentRecord[];
  conflicts: DocumentConflict[];
  duplicatesCount: number;
  missingChecklist: MissingDocumentChecklistItem[];
}

export function enrichAutoFillBatch(
  perFile: FileExtractionResult[],
  mergedBatch: { merged: DocumentAutoFillPayload; files: ClientDocumentRecord[] },
  rawInputs: UploadFileInput[],
  existingClient?: Client | null,
  retentionDays = 2555
): EnrichedAutoFillBatchResponse {
  const existingDocs = existingClient?.documents || [];
  const seenHashesInBatch = new Map<string, { fileName: string; documentId?: string }>();
  const priorFileValues = new Map<string, { value: string; source: string }>();
  const allConflicts: DocumentConflict[] = [];
  let duplicatesCount = 0;

  const files: ClientDocumentRecord[] = mergedBatch.files.map((docRec, idx) => {
    const raw = rawInputs[idx];
    const perResult = perFile[idx]?.extracted || mergedBatch.merged;
    let payloadBuffer: Buffer;
    if (raw?.contentBase64) {
      const cleaned = raw.contentBase64.includes(',') ? raw.contentBase64.split(',').pop() || '' : raw.contentBase64;
      payloadBuffer = Buffer.from(cleaned, 'base64');
    } else {
      payloadBuffer = Buffer.from(raw?.rawText || docRec.extractedTextPreview || docRec.fileName, 'utf8');
    }

    const sha256Hash = sha256Hex(payloadBuffer);
    const existingDocMatch = existingDocs.find((d) => d.sha256Hash && d.sha256Hash === sha256Hash);
    const batchDocMatch = seenHashesInBatch.get(sha256Hash);
    const isDuplicate = Boolean(existingDocMatch || batchDocMatch);
    if (isDuplicate) duplicatesCount++;
    if (!seenHashesInBatch.has(sha256Hash)) {
      seenHashesInBatch.set(sha256Hash, { fileName: docRec.fileName, documentId: docRec.id });
    }

    const fieldConfidences = buildFieldConfidences(docRec.fileName, perResult);
    const conflicts = detectDocumentConflicts(docRec.fileName, perResult, existingClient, priorFileValues);
    allConflicts.push(...conflicts);

    const previewSource = docRec.extractedTextPreview || raw?.rawText || '';
    const redactedTextPreview = redactSensitiveText(previewSource).redacted;

    const encryptSource = raw?.rawText || previewSource || payloadBuffer.slice(0, 512 * 1024).toString('utf8');
    const encryptedContent = encryptPayload(encryptSource, 'truebuild-doc-v1');

    return {
      ...docRec,
      sha256Hash,
      isDuplicate,
      duplicateOfFileName: existingDocMatch?.fileName || batchDocMatch?.fileName,
      duplicateOfDocumentId: existingDocMatch?.id || batchDocMatch?.documentId,
      reviewStatus: conflicts.length > 0 ? 'CONFLICT' : 'NEEDS_REVIEW',
      fieldConfidences,
      conflicts,
      redactedTextPreview,
      extractedTextPreview: redactedTextPreview,
      encryptedContent,
      archived: false,
      retainUntil: computeRetainUntil(docRec.uploadedAt || new Date().toISOString(), retentionDays),
    };
  });

  return {
    merged: mergedBatch.merged,
    files,
    conflicts: allConflicts,
    duplicatesCount,
    missingChecklist: computeMissingDocumentChecklist(existingClient),
  };
}

export function applyIntelligentDocumentsToClient(
  client: Client,
  merged: DocumentAutoFillPayload,
  areas: AutoFillArea[],
  files: ClientDocumentRecord[],
  options?: { extraSeedEins?: Iterable<string>; selectedFieldKeys?: string[] }
): { updatedFields: string[]; rejectedFields: string[]; conflicts: DocumentConflict[] } {
  const rejectedFields: string[] = [];
  const clonedMerged: DocumentAutoFillPayload = JSON.parse(JSON.stringify(merged));

  if (!client.seeded && clonedMerged.business?.ein && isGeneratedSeedEin(clonedMerged.business.ein, options?.extraSeedEins)) {
    rejectedFields.push('ein (generated test/seed EIN blocked from live client record)');
    delete clonedMerged.business.ein;
  }

  const result = applyAutoFillToClient(client, clonedMerged, areas, files, {
    selectedFieldKeys: options?.selectedFieldKeys,
  });

  const nowIso = new Date().toISOString();
  if (!client.fieldSources) client.fieldSources = {};
  const docs = client.documents || [];
  // applyAutoFillToClient prepends newly uploaded docs at the start of client.documents
  const addedDocs = docs.slice(0, files.length);

  const DL_PRIORITY_FIELD_KEYS = new Set(['firstName', 'lastName', 'dateOfBirth', 'address', 'city', 'state', 'zip']);

  // Record provenance with Driver's License / ID winning over non-ID docs for Name, DOB, and Address
  const docIndices = addedDocs
    .map((d, idx) => ({ idx, isGovId: String(d.category || '').toUpperCase() === 'GOVERNMENT_ID' }))
    .sort((a, b) => Number(a.isGovId) - Number(b.isGovId));

  for (const { idx, isGovId } of docIndices) {
    const docRecord: ClientDocumentRecord = addedDocs[idx];
    const src = files[idx];
    if (!docRecord.redactedTextPreview && docRecord.extractedTextPreview) {
      docRecord.redactedTextPreview = redactSensitiveText(docRecord.extractedTextPreview).redacted;
      docRecord.extractedTextPreview = docRecord.redactedTextPreview;
    }
    if (!docRecord.encryptedContent && (docRecord.redactedTextPreview || docRecord.summary)) {
      docRecord.encryptedContent = encryptPayload(
        docRecord.redactedTextPreview || docRecord.summary || docRecord.fileName,
        'truebuild-doc-v1'
      );
    }
    if (!docRecord.retainUntil) {
      docRecord.retainUntil = computeRetainUntil(docRecord.uploadedAt || nowIso);
    }

    const confidences = src?.fieldConfidences || buildFieldConfidences(docRecord.fileName, clonedMerged);
    for (const [fieldKey, fc] of Object.entries(confidences)) {
      if (fieldKey === 'ein' && rejectedFields.length > 0) continue;
      if (
        !isGovId &&
        DL_PRIORITY_FIELD_KEYS.has(fieldKey) &&
        client.fieldSources[fieldKey]?.category === 'GOVERNMENT_ID'
      ) {
        continue;
      }
      client.fieldSources[fieldKey] = {
        documentId: docRecord.id,
        fileName: docRecord.fileName,
        category: docRecord.category,
        confidence: isGovId && DL_PRIORITY_FIELD_KEYS.has(fieldKey) ? Math.max(98, fc.confidence) : fc.confidence,
        extractedAt: nowIso,
      };
    }
  }

  const cs = client.creditProfile?.currentScores;
  if (cs && (cs.equifax || cs.experian || cs.transunion)) {
    if (!client.creditProfile.scoreHistory) client.creditProfile.scoreHistory = [];
    const today = nowIso.split('T')[0];
    const last = client.creditProfile.scoreHistory[client.creditProfile.scoreHistory.length - 1];
    const changed =
      !last ||
      last.equifax !== (cs.equifax ?? null) ||
      last.experian !== (cs.experian ?? null) ||
      last.transunion !== (cs.transunion ?? null);
    if (changed) {
      client.creditProfile.scoreHistory.push({
        date: today,
        equifax: cs.equifax ?? null,
        experian: cs.experian ?? null,
        transunion: cs.transunion ?? null,
        source: files[0]?.fileName || 'Document Intake',
      });
    }
  }

  const conflicts = files.flatMap((f) => f.conflicts || []);
  return {
    updatedFields: result.updatedFields,
    rejectedFields,
    conflicts,
  };
}

export function findSupportingDocumentsForCreditor(
  client: Client,
  creditor: string,
  bureau?: string
): ClientDocumentRecord[] {
  const docs = (client.documents || []).filter((d) => !d.archived);
  const credLow = creditor.toLowerCase();
  const bureauLow = (bureau || '').toLowerCase();
  return docs.filter((d) => {
    const cat = String(d.category || '').toUpperCase();
    if (cat === 'GOVERNMENT_ID' || cat === 'UTILITY_OR_ADDRESS' || cat === 'CREDIT_REPORT' || cat === 'BUREAU_RESPONSE') {
      return true;
    }
    const text = `${d.fileName} ${d.summary || ''} ${d.redactedTextPreview || ''}`.toLowerCase();
    if (credLow && text.includes(credLow)) return true;
    if (bureauLow && text.includes(bureauLow)) return true;
    return false;
  });
}

export function buildDocumentHashDigest(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}
