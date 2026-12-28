import React, { useRef, useState } from 'react';
import {
  Upload,
  FileText,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  Check,
  FolderOpen,
  User,
  Building2,
  CreditCard,
  ShieldCheck,
  ShieldAlert,
  CopyCheck,
  Eye,
  Lock,
  Archive,
  CheckSquare,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import type {
  AutoFillArea,
  ClientDocumentRecord,
  CreditBureauTag,
  DocumentAutoFillPayload,
  DocumentConflict,
  FieldSourceAttribution,
  MissingDocumentChecklistItem,
} from '../types/credit';

const API = '/api';

const AREA_META: Record<
  AutoFillArea,
  { label: string; description: string; group: 'Personal' | 'Business'; icon: any }
> = {
  identity: {
    label: 'Personal Profile & Address',
    description: 'Legal name, email, phone, street address, city, state, ZIP',
    group: 'Personal',
    icon: User,
  },
  creditProfile: {
    label: 'Personal Credit Scores & Accounts',
    description: 'Equifax, Experian & TransUnion scores, personal cards, negative items & report text',
    group: 'Personal',
    icon: CreditCard,
  },
  business: {
    label: 'Business Entity & EIN (Optional)',
    description: 'Legal LLC/Corp name, EIN, formation state/year, NAICS, business bank & revenue',
    group: 'Business',
    icon: Building2,
  },
  serviceConnections: {
    label: 'Credit Monitoring (Optional)',
    description: 'Optional SmartCredit/IdentityIQ connection — not required if uploading 3 reports directly',
    group: 'Business',
    icon: ShieldCheck,
  },
};

export interface DocumentAutoFillPanelProps {
  mode: 'onboarding' | 'client' | 'intake' | 'portal';
  clientId?: string;
  intakeToken?: string;
  existingDocuments?: ClientDocumentRecord[];
  fieldSources?: Record<string, FieldSourceAttribution>;
  missingChecklist?: MissingDocumentChecklistItem[];
  currentValues?: Record<string, string>;
  existingScores?: { equifax?: number; experian?: number; transunion?: number };
  compact?: boolean;
  onRemoveDocument?: (docId: string) => void | Promise<void>;
  onApplyExtraction?: (
    extraction: DocumentAutoFillPayload,
    selectedAreas: AutoFillArea[],
    files: ClientDocumentRecord[],
    selectedFieldKeys?: string[]
  ) => void | Promise<void>;
  onClientUpdated?: (updatedClient: any) => void;
}

function normDiffVal(v?: string | null): string {
  return String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function deriveDefaultSelectedFields(
  payload: DocumentAutoFillPayload,
  currentValues?: Record<string, string>,
  conflicts?: DocumentConflict[],
  docs?: ClientDocumentRecord[]
): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  const hasGovId = (docs || []).some(
    (d) => String(d.category || '').toUpperCase() === 'GOVERNMENT_ID'
  );
  const mismatchWarning = Boolean(
    payload.creditProfile?.personalInfoOnReport?.identityMismatchWarning
  );

  for (const field of payload.detectedFields || []) {
    const cur = (currentValues?.[field.field] || '').trim();
    const differs = cur !== '' && normDiffVal(cur) !== normDiffVal(field.value);
    const hasHighConflict = (conflicts || []).some(
      (c) => c.field === field.field && c.severity === 'HIGH'
    );
    const nameMismatchBlocked =
      mismatchWarning &&
      (field.field === 'fullName' ||
        field.field === 'firstName' ||
        field.field === 'lastName') &&
      !hasGovId;

    // Never silently overwrite an existing differing value or unverified report name variant
    result[field.field] =
      !differs && !nameMismatchBlocked && (!hasHighConflict || hasGovId);
  }
  return result;
}

function readFileAsBase64(file: File): Promise<{
  fileName: string;
  mimeType: string;
  contentBase64: string;
  sizeBytes: number;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      const contentBase64 = idx >= 0 ? result.slice(idx + 1) : result;
      resolve({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64,
        sizeBytes: file.size,
      });
    };
    reader.onerror = () => reject(new Error(`Failed to read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function DocumentAutoFillPanel({
  mode,
  clientId,
  intakeToken,
  existingDocuments = [],
  fieldSources = {},
  missingChecklist = [],
  currentValues = {},
  existingScores,
  compact = false,
  onRemoveDocument,
  onApplyExtraction,
  onClientUpdated,
}: DocumentAutoFillPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const busyRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [extraction, setExtraction] = useState<DocumentAutoFillPayload | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<ClientDocumentRecord[]>([]);
  const [batchConflicts, setBatchConflicts] = useState<DocumentConflict[]>([]);
  const [duplicatesCount, setDuplicatesCount] = useState(0);
  const [inspectDocId, setInspectDocId] = useState<string | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectPayload, setInspectPayload] = useState<any>(null);
  const [verifyBusyId, setVerifyBusyId] = useState<string | null>(null);
  const [selectedAreas, setSelectedAreas] = useState<Record<AutoFillArea, boolean>>({
    identity: true,
    business: true,
    creditProfile: true,
    serviceConnections: true,
  });
  const [selectedFields, setSelectedFields] = useState<Record<string, boolean>>({});

  const handleFiles = async (fileList: FileList | File[], bureauHint?: CreditBureauTag) => {
    if (busyRef.current) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setError('');
    setSuccessMsg('');
    if (!bureauHint) {
      // Never allow an old extraction preview to be applied after a failed new batch upload.
      setExtraction(null);
      setUploadedFiles([]);
    }
    const maxBytes = 15 * 1024 * 1024;
    if (files.length > 10) {
      setError('Choose up to 10 files per batch.');
      return;
    }
    if (files.some(file => file.size === 0 || file.size > maxBytes)) {
      setError('Each document must be non-empty and no larger than 15 MB.');
      return;
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > 17 * 1024 * 1024) {
      setError('This batch is too large to upload. Split the files into batches of 17 MB or less.');
      return;
    }
    busyRef.current = true;
    setExtracting(true);

    try {
      const encodedRaw = await Promise.all(files.map(readFileAsBase64));
      const encoded = encodedRaw.map((item) => ({
        ...item,
        ...(bureauHint ? { categoryHint: 'CREDIT_REPORT', bureauHint } : {}),
      }));
      const endpoint =
        mode === 'client' && clientId
          ? `${API}/clients/${clientId}/documents/extract`
          : mode === 'portal'
          ? `${API}/portal/documents/extract`
          : mode === 'intake' && intakeToken
          ? `${API}/clients/intake/${intakeToken}/extract-document`
          : `${API}/documents/extract`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'portal' ? { files: encoded, autoApply: false } : { files: encoded }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Extraction failed (HTTP ${res.status})`);
      }

      if (mode === 'intake') {
        const d = json.data || {};
        const intakePayload: DocumentAutoFillPayload = {
          identity: {
            firstName: d.firstName || undefined,
            lastName: d.lastName || undefined,
            dateOfBirth: d.dateOfBirth || undefined,
            email: d.email || undefined,
            phone: d.phone || undefined,
            address: d.address || undefined,
            city: d.city || undefined,
            state: d.state || undefined,
            zip: d.zip || undefined,
          },
          business: {
            companyName: d.companyName || undefined,
            ein: d.ein || undefined,
            businessType: d.businessType || undefined,
            formationState: d.formationState || undefined,
          },
          creditProfile: {
            scores: d.scores || {},
            bureauSources: d.bureauSources || {},
            negativeItems: d.negativeItems || [],
            debtAccounts: d.debtAccounts || [],
            inquiries: d.inquiries || [],
            currentUtilization: d.currentUtilization,
            totalAvailableCredit: d.totalAvailableCredit,
            totalDebt: d.totalDebt,
            oldestAccountAge: d.oldestAccountAge,
            numberOfInquiries: d.inquiriesCount,
            personalInfoOnReport: d.personalInfoOnReport,
            reportText: d.reportText || '',
          },
          serviceConnections: {},
          detectedFields: [],
          category: d.files?.[0]?.category || 'CREDIT_REPORT',
          extractionMethod: d.files?.[0]?.extractionMethod || 'DETERMINISTIC',
          warnings: d.warnings || [],
          parseNotes: [],
          extractedText: d.reportText || '',
        };
        setUploadedFiles((prev) => (bureauHint ? [...prev.filter((p) => p.bureauHint !== bureauHint), ...(d.files || [])] : d.files || []));
        setExtraction(intakePayload);
        await onApplyExtraction?.(intakePayload, ['identity', 'business', 'creditProfile'], d.files || []);
        setSuccessMsg(
          `Read ${files.length} document(s) and auto-filled ${
            d.reportText ? `${d.reportText.length.toLocaleString()} characters of report text & intake fields` : 'available intake fields'
          }.`
        );
        return;
      }

      const incomingMerged: DocumentAutoFillPayload = json.data.merged;
      const incomingDocs: ClientDocumentRecord[] = json.data.files || [];
      let combinedMerged = incomingMerged;
      let combinedDocs = incomingDocs;

      // When uploading Equifax / Experian / TransUnion one at a time, accumulate across bureaus in preview
      if (bureauHint && extraction) {
        const prevCp = extraction.creditProfile || {};
        const nextCp = incomingMerged.creditProfile || {};
        combinedDocs = [
          ...uploadedFiles.filter((d) => d.bureauHint !== bureauHint),
          ...incomingDocs,
        ];
        const negSeen = new Set<string>();
        const mergedNegs = [
          ...(prevCp.negativeItems || []).filter(
            (n) => String(n.bureau || '').toLowerCase() !== String(bureauHint).toLowerCase()
          ),
          ...(nextCp.negativeItems || []),
        ].filter((n) => {
          const k = `${n.type}:${n.creditor.toLowerCase()}:${(n.bureau || '').toLowerCase()}:${n.balance ?? ''}:${n.dateOpened || ''}`;
          if (negSeen.has(k)) return false;
          negSeen.add(k);
          return true;
        });
        const debtSeen = new Set<string>();
        const mergedDebts = [
          ...(prevCp.debtAccounts || []).filter(
            (d) => String(d.bureau || '').toLowerCase() !== String(bureauHint).toLowerCase()
          ),
          ...(nextCp.debtAccounts || []),
        ].filter((d) => {
          const k = `${d.creditor.toLowerCase()}:${(d.accountNumber || d.type).toLowerCase()}:${d.balance}:${d.dateOpened || ''}`;
          if (debtSeen.has(k)) return false;
          debtSeen.add(k);
          return true;
        });
        const inqSeen = new Set<string>();
        const mergedInqs = [
          ...(prevCp.inquiries || []).filter(
            (q) => String(q.bureau || '').toLowerCase() !== String(bureauHint).toLowerCase()
          ),
          ...(nextCp.inquiries || []),
        ].filter((q) => {
          const k = `${q.creditor.toLowerCase()}:${(q.bureau || '').toLowerCase()}:${q.dateOpened || ''}`;
          if (inqSeen.has(k)) return false;
          inqSeen.add(k);
          return true;
        });
        const prevHasGovId = uploadedFiles.some((d) => String(d.category || '').toUpperCase() === 'GOVERNMENT_ID');
        const nextHasGovId = incomingDocs.some((d) => String(d.category || '').toUpperCase() === 'GOVERNMENT_ID');
        combinedMerged = {
          ...extraction,
          identity:
            nextHasGovId && !prevHasGovId
              ? { ...extraction.identity, ...incomingMerged.identity }
              : { ...incomingMerged.identity, ...extraction.identity },
          business: { ...incomingMerged.business, ...extraction.business },
          serviceConnections: { ...incomingMerged.serviceConnections, ...extraction.serviceConnections },
          detectedFields: [...extraction.detectedFields, ...incomingMerged.detectedFields],
          creditProfile: {
            scores: { ...(prevCp.scores || {}), ...(nextCp.scores || {}) },
            bureauSources: { ...(prevCp.bureauSources || {}), ...(nextCp.bureauSources || {}) },
            negativeItems: mergedNegs,
            debtAccounts: mergedDebts,
            inquiries: mergedInqs,
            totalAvailableCredit: Math.max(prevCp.totalAvailableCredit ?? 0, nextCp.totalAvailableCredit ?? 0) || undefined,
            totalDebt: Math.max(prevCp.totalDebt ?? 0, nextCp.totalDebt ?? 0) || undefined,
            currentUtilization: nextCp.currentUtilization ?? prevCp.currentUtilization,
            oldestAccountAge: Math.max(prevCp.oldestAccountAge ?? 0, nextCp.oldestAccountAge ?? 0) || undefined,
            numberOfInquiries: Math.max(prevCp.numberOfInquiries ?? 0, nextCp.numberOfInquiries ?? 0) || undefined,
            personalInfoOnReport: {
              ...(prevCp.personalInfoOnReport || {}),
              ...(nextCp.personalInfoOnReport || {}),
              identityMismatchWarning:
                nextCp.personalInfoOnReport?.identityMismatchWarning ||
                prevCp.personalInfoOnReport?.identityMismatchWarning,
              nameVariants: Array.from(
                new Set([
                  ...(prevCp.personalInfoOnReport?.nameVariants || []),
                  ...(nextCp.personalInfoOnReport?.nameVariants || []),
                ])
              ),
            },
            reportSummary: nextCp.reportSummary || prevCp.reportSummary,
            reportText: [prevCp.reportText, nextCp.reportText].filter(Boolean).join('\n\n---\n\n'),
          },
          warnings: Array.from(new Set([...extraction.warnings, ...incomingMerged.warnings])),
          parseNotes: [...extraction.parseNotes, ...incomingMerged.parseNotes],
          extractedText: [extraction.extractedText, incomingMerged.extractedText].filter(Boolean).join('\n\n'),
        };
      }

      const mergedConflicts =
        json.data.conflicts || combinedDocs.flatMap((d) => d.conflicts || []);
      const defaultFields = deriveDefaultSelectedFields(
        combinedMerged,
        currentValues,
        mergedConflicts,
        combinedDocs
      );

      setExtraction(combinedMerged);
      setUploadedFiles(combinedDocs);
      setBatchConflicts(mergedConflicts);
      setDuplicatesCount(
        Number(json.data.duplicatesCount || combinedDocs.filter((d) => d.isDuplicate).length)
      );
      setSelectedFields(defaultFields);

      // Enable areas that have detected data by default
      const areasWithData = new Set(combinedMerged.detectedFields.map((f) => f.area));
      if (combinedMerged.creditProfile.reportText) areasWithData.add('creditProfile');
      const nextAreas = {
        identity: areasWithData.has('identity'),
        business: areasWithData.has('business'),
        creditProfile: areasWithData.has('creditProfile'),
        serviceConnections: areasWithData.has('serviceConnections'),
      };
      setSelectedAreas(nextAreas);

      // In onboarding mode, populate ONLY safe/blank fields immediately; leave conflicting diffs for explicit apply
      if (mode === 'onboarding' && onApplyExtraction) {
        const safeFieldKeys = Object.entries(defaultFields)
          .filter(([, checked]) => checked)
          .map(([k]) => k);
        const safeAreas = (Object.keys(nextAreas) as AutoFillArea[]).filter((a) => {
          if (!nextAreas[a]) return false;
          if (a === 'creditProfile' && combinedMerged.creditProfile.reportText) return true;
          return combinedMerged.detectedFields.some(
            (f) => f.area === a && safeFieldKeys.includes(f.field)
          );
        });
        const heldDiffCount = combinedMerged.detectedFields.filter(
          (f) => !defaultFields[f.field]
        ).length;
        if (safeAreas.length > 0 || safeFieldKeys.length > 0) {
          await onApplyExtraction(combinedMerged, safeAreas, combinedDocs, safeFieldKeys);
        }
        setSuccessMsg(
          `Read ${combinedDocs.length} document(s) and auto-filled ${safeFieldKeys.length} blank/verified field(s) directly into the client form below.${
            heldDiffCount > 0
              ? ` ${heldDiffCount} differing or mismatched field(s) are held unchecked in the Diff Preview for your manual review.`
              : ''
          }`
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to read uploaded documents.');
    } finally {
      busyRef.current = false;
      setExtracting(false);
    }
  };

  const toggleArea = (area: AutoFillArea) => {
    setSelectedAreas((prev) => ({ ...prev, [area]: !prev[area] }));
  };

  const toggleField = (fieldKey: string, area: AutoFillArea) => {
    setSelectedFields((prev) => {
      const nextVal = !prev[fieldKey];
      if (nextVal) {
        setSelectedAreas((a) => ({ ...a, [area]: true }));
      }
      return { ...prev, [fieldKey]: nextVal };
    });
  };

  const handleRemoveDoc = async (docId: string) => {
    setUploadedFiles((prev) => prev.filter((d) => d.id !== docId));
    if (onRemoveDocument) {
      try {
        await onRemoveDocument(docId);
      } catch (err: any) {
        setError(err?.message || 'Failed to remove document.');
      }
    }
  };

  const applySelected = async (runAiAnalysis = false) => {
    if (!extraction || busyRef.current) return;
    const chosen = (Object.keys(selectedAreas) as AutoFillArea[]).filter((a) => selectedAreas[a]);
    const chosenFieldKeys = extraction.detectedFields
      .filter((f) => chosen.includes(f.area) && selectedFields[f.field])
      .map((f) => f.field);
    if (chosen.length === 0) {
      setError('Select at least one area to auto-fill.');
      return;
    }

    setError('');
    setSuccessMsg('');
    busyRef.current = true;
    setApplying(true);
    try {
      if (mode === 'client' && clientId) {
        const res = await fetch(`${API}/clients/${clientId}/documents/apply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            extraction,
            selectedAreas: chosen,
            selectedFieldKeys: chosenFieldKeys,
            files: uploadedFiles,
            runAiAnalysis,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json?.error || `Failed to save auto-fill (HTTP ${res.status})`);
        }
        const updatedList: string[] = json.data.updatedFields || [];
        const aiCount: number = Number(json.data.agentsCompleted || 0);
        setSuccessMsg(
          updatedList.length > 0
            ? `Saved & auto-filled ${updatedList.length} field(s)${aiCount > 0 ? ` + ran ${aiCount} AI agents` : ''}: ${updatedList.slice(0, 6).join(', ')}${
                updatedList.length > 6 ? '…' : ''
              }`
            : aiCount > 0
            ? `Document recorded and ${aiCount} AI agents analyzed the profile.`
            : 'Document recorded in client vault.'
        );
        onClientUpdated?.(json.data.client);
      } else if (mode === 'portal') {
        const res = await fetch(`${API}/portal/documents/apply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            extraction,
            selectedAreas: chosen,
            selectedFieldKeys: chosenFieldKeys,
            files: uploadedFiles,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json?.error || `Failed to save auto-fill (HTTP ${res.status})`);
        }
        const updatedList: string[] = json.data.updatedFields || [];
        setSuccessMsg(
          updatedList.length > 0
            ? `Saved & auto-filled ${updatedList.length} field(s): ${updatedList.slice(0, 6).join(', ')}${
                updatedList.length > 6 ? '…' : ''
              }`
            : 'Document saved to your portal vault.'
        );
        if (json.data?.portal) onClientUpdated?.(json.data.portal);
      } else {
        await onApplyExtraction?.(extraction, chosen, uploadedFiles, chosenFieldKeys);
        setSuccessMsg(
          `Applied ${chosenFieldKeys.length} selected field(s) into form.`
        );
      }
      setExtraction(null);
      if (mode === 'client' || mode === 'portal') {
        setUploadedFiles([]);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to apply auto-fill.');
    } finally {
      busyRef.current = false;
      setApplying(false);
    }
  };

  const detectedByArea = (area: AutoFillArea) =>
    (extraction?.detectedFields || []).filter((f) => f.area === area);

  const lookupConfidenceForField = (fieldName: string) => {
    for (const f of uploadedFiles) {
      const hit = f.fieldConfidences?.[fieldName];
      if (hit) return hit;
    }
    return null;
  };

  const openSideBySideViewer = async (docId: string) => {
    if (!clientId) return;
    if (inspectDocId === docId) {
      setInspectDocId(null);
      setInspectPayload(null);
      return;
    }
    setInspectDocId(docId);
    setInspectLoading(true);
    try {
      const res = await fetch(`${API}/clients/${clientId}/documents/${docId}/content`);
      const json = await res.json();
      if (res.ok && json.success) {
        setInspectPayload(json.data);
      } else {
        setError(json?.error || 'Could not load document side-by-side content.');
      }
    } catch (e: any) {
      setError(e?.message || 'Network error reading encrypted document payload.');
    } finally {
      setInspectLoading(false);
    }
  };

  const verifyOrArchiveDoc = async (docId: string, archived?: boolean) => {
    if (!clientId) return;
    setVerifyBusyId(docId);
    setError('');
    try {
      const res = await fetch(`${API}/clients/${clientId}/documents/${docId}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(typeof archived === 'boolean' ? { archived } : { resolveConflicts: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Verification failed.');
      }
      onClientUpdated?.(json.data.client);
      if (inspectDocId === docId && !archived) {
        void openSideBySideViewer(docId);
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to update document review status.');
    } finally {
      setVerifyBusyId(null);
    }
  };

  return (
    <div aria-busy={extracting || applying} className={compact ? 'space-y-4' : 'space-y-5'}>
      {/* Drag & Drop Upload Box */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!busyRef.current) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.length) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-xl border-2 border-dashed transition-colors ${
          compact ? 'p-4' : 'p-6'
        } ${
          dragging
            ? 'border-[#D4AF6A] bg-[#D4AF6A]/10'
            : 'border-white/[0.15] bg-canvas-base/70 hover:border-[#D4AF6A]/50'
        }`}
      >
        <input
          ref={inputRef}
          id={`doc-upload-${mode}`}
          type="file"
          multiple
          disabled={extracting || applying}
          accept=".pdf,.docx,.txt,.csv,.tsv,.html,.htm,.json,.md,.eml,.png,.jpg,.jpeg,.webp"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl border border-[#D4AF6A]/35 bg-[#D4AF6A]/10 flex items-center justify-center shrink-0">
              {extracting ? (
                <Loader2 className="w-5 h-5 text-[#E4C484] animate-spin" />
              ) : (
                <Upload className="w-5 h-5 text-[#E4C484]" />
              )}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-white">
                  {extracting ? 'Reading & Extracting Documents…' : 'Upload Documents to Read & Auto-Fill'}
                </span>
                <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-[#D4AF6A]/10 text-[#E4C484] border border-[#D4AF6A]/30">
                  PDF · DOCX · CSV · HTML · JSON · TXT · Image
                </span>
              </div>
              <p className="text-xs text-lux-secondary leading-relaxed">
                Upload all 3 personal credit reports (Equifax, Experian, TransUnion — no SmartCredit required) together or individually, plus ID, EIN, or bank docs. {mode === 'intake' ? 'Detected name and report text will populate your intake form for review.' : 'Review Personal vs Business extracted fields before applying to a client file.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(uploadedFiles.length > 0 || existingDocuments.length > 0) && (
              <span className="text-[10px] font-mono px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                {uploadedFiles.length + existingDocuments.filter((d) => !uploadedFiles.some((u) => u.id === d.id)).length} Attached
              </span>
            )}
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={extracting || applying}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#D4AF6A] hover:bg-[#E4C484] disabled:opacity-50 text-[#08090C] font-semibold px-4 py-2.5 text-xs shrink-0 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>
                {extracting
                  ? 'Extracting…'
                  : uploadedFiles.length > 0 || existingDocuments.length > 0
                  ? 'Add / Replace Files'
                  : 'Choose Files'}
              </span>
            </button>
          </div>
        </div>

        {/* Dedicated 3-Bureau Report Uploaders (Skip SmartCredit) */}
        <div className="mt-4 pt-3.5 border-t border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#D4AF6A]">
              Direct 3-Bureau Report Upload (No SmartCredit Needed)
            </span>
            <span className="text-[10px] text-slate-400">
              Upload AnnualCreditReport.com or individual bureau PDFs/files per bureau
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(['Equifax', 'Experian', 'TransUnion'] as const).map((bureau) => {
              const matchedDoc =
                uploadedFiles.find((d) => d.bureauHint === bureau) ||
                existingDocuments.find((d) => d.bureauHint === bureau);
              const scoreVal =
                bureau === 'Equifax'
                  ? extraction?.creditProfile?.scores?.equifax ??
                    matchedDoc?.parsedScore ??
                    existingScores?.equifax
                  : bureau === 'Experian'
                  ? extraction?.creditProfile?.scores?.experian ??
                    matchedDoc?.parsedScore ??
                    existingScores?.experian
                  : extraction?.creditProfile?.scores?.transunion ??
                    matchedDoc?.parsedScore ??
                    existingScores?.transunion;
              const uploadInputId = `doc-upload-${bureau.toLowerCase()}-${mode}`;
              return (
                <div
                  key={bureau}
                  className={`rounded-lg border px-3 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors ${
                    matchedDoc
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-white/[0.1] bg-surface-subtle hover:border-[#D4AF6A]/45 text-slate-200'
                  }`}
                >
                  <label htmlFor={uploadInputId} className="min-w-0 flex-1 cursor-pointer">
                    <div className="font-semibold flex items-center gap-1.5">
                      <span>{bureau}</span>
                      {scoreVal !== undefined && scoreVal !== null && scoreVal > 0 && (
                        <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-black/35 text-[#E4C484]">
                          {scoreVal}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-300 truncate">
                      {matchedDoc ? matchedDoc.fileName : `Upload ${bureau} report`}
                    </div>
                    {matchedDoc && (
                      <div className="text-[9px] font-mono text-slate-400">
                        Parsed {new Date(matchedDoc.uploadedAt).toLocaleDateString()}
                      </div>
                    )}
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <label
                      htmlFor={uploadInputId}
                      title={matchedDoc ? `Replace ${bureau} report` : `Upload ${bureau} report`}
                      className="cursor-pointer rounded px-2 py-1 text-[10px] font-mono bg-white/[0.06] hover:bg-white/[0.12] text-[#D4AF6A] inline-flex items-center gap-1"
                    >
                      {matchedDoc ? (
                        <>
                          <RefreshCw className="w-3 h-3" />
                          <span>Replace</span>
                        </>
                      ) : (
                        <Upload className="w-3.5 h-3.5 text-[#D4AF6A]" />
                      )}
                      <input
                        id={uploadInputId}
                        type="file"
                        className="sr-only"
                        disabled={extracting || applying}
                        accept=".pdf,.docx,.txt,.csv,.tsv,.html,.htm,.png,.jpg,.jpeg,.webp"
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            void handleFiles(e.target.files, bureau);
                            e.target.value = '';
                          }
                        }}
                      />
                    </label>
                    {matchedDoc && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveDoc(matchedDoc.id)}
                        title={`Remove ${bureau} document`}
                        className="rounded p-1 text-slate-400 hover:text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {(() => {
            const visibleReceipts =
              uploadedFiles.length > 0
                ? [
                    ...uploadedFiles,
                    ...existingDocuments.filter((d) => !uploadedFiles.some((u) => u.id === d.id)),
                  ]
                : existingDocuments;
            if (visibleReceipts.length === 0) return null;
            return (
              <div className="mt-3 pt-3 border-t border-white/[0.06] space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  Uploaded File Receipts ({visibleReceipts.length})
                </div>
                <div className="flex flex-wrap gap-2">
                  {visibleReceipts.map((doc) => (
                    <div
                      key={doc.id}
                      className="inline-flex items-center gap-2 rounded-md border border-emerald-500/30 bg-black/30 px-2.5 py-1 text-[11px] font-mono text-slate-200"
                    >
                      <FileText className="w-3 h-3 text-emerald-400 shrink-0" />
                      <span className="max-w-[180px] truncate">{doc.fileName}</span>
                      <span className="text-slate-400">
                        {doc.bureauHint || doc.category} · {new Date(doc.uploadedAt).toLocaleDateString()}
                        {doc.parsedScore ? ` · ${doc.parsedScore}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveDoc(doc.id)}
                        className="text-slate-400 hover:text-rose-300"
                        title={`Remove ${doc.fileName}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div role="status" className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/35 text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Extraction Preview & Selective Auto-Fill Controls */}
      {extraction && mode !== 'intake' && (
        <div className="rounded-xl bg-surface-subtle border border-[#D4AF6A]/35 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-[#D4AF6A]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Document Reader Results</span>
                {(uploadedFiles.some((d) => String(d.category || '').toUpperCase() === 'GOVERNMENT_ID') ||
                  Object.values(fieldSources).some((s) => s?.category === 'GOVERNMENT_ID')) && (
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                    Driver&apos;s License Priority (First)
                  </span>
                )}
              </div>
              <h3 className="text-sm font-semibold text-white mt-0.5">
                {uploadedFiles.length} document(s) read · {extraction.detectedFields.length} field(s) extracted
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={applying || extracting} onClick={() => { setExtraction(null); setUploadedFiles([]); setError(''); }} className="px-3 py-2 text-sm font-medium text-lux-secondary hover:text-white rounded-lg border border-white/[0.12]">Discard preview</button>
            <button
              type="button"
              onClick={() => applySelected(false)}
              disabled={applying || extracting || !Object.values(selectedAreas).some(Boolean)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#08090C] font-semibold px-4 py-2 text-xs transition-colors"
            >
              {applying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>
                {applying
                  ? 'Applying…'
                  : mode === 'client' || mode === 'portal'
                  ? 'Save & Auto-Fill Selected Areas'
                  : 'Apply Selected Fields to Form'}
              </span>
            </button>
            {mode === 'client' && clientId && (extraction.creditProfile.reportText || detectedByArea('creditProfile').length > 0) && (
              <button
                type="button"
                onClick={() => applySelected(true)}
                disabled={applying || extracting || !Object.values(selectedAreas).some(Boolean)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF6A] hover:bg-[#E4C484] disabled:opacity-50 text-[#08090C] font-semibold px-4 py-2 text-xs transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Save, Fill File &amp; Run 8-Agent AI</span>
              </button>
            )}
            </div>
          </div>

          {extraction.warnings.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs space-y-1">
              {extraction.warnings.map((w, i) => (
                <div key={i} className="flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Uploaded File Badges with Duplicate Detection */}
          {uploadedFiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {uploadedFiles.map((doc) => (
                <span
                  key={doc.id}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-canvas-base border text-[11px] font-mono ${
                    doc.isDuplicate
                      ? 'border-amber-500/45 text-amber-200'
                      : 'border-white/[0.1] text-slate-200'
                  }`}
                >
                  <FileText className="w-3 h-3 text-[#D4AF67]" />
                  <span>{doc.fileName}</span>
                  <span className="text-slate-500">· {doc.category}</span>
                  {doc.isDuplicate && (
                    <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/35 text-[9px] uppercase">
                      Duplicate {doc.duplicateOfFileName ? `of ${doc.duplicateOfFileName}` : ''}
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}

          {/* Identity Name Variant & Conflicting Information Alerts */}
          {(batchConflicts.length > 0 ||
            duplicatesCount > 0 ||
            Boolean(extraction.creditProfile.personalInfoOnReport?.identityMismatchWarning)) && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/35 p-3.5 space-y-2 text-xs">
              {extraction.creditProfile.personalInfoOnReport?.identityMismatchWarning && (
                <div className="flex items-start gap-2 rounded bg-rose-500/15 border border-rose-500/35 px-3 py-2 text-rose-200">
                  <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-rose-100">
                      Identity Mismatch / Report Name Variant Detected — Verified Client Name Protected
                    </div>
                    <div className="mt-0.5 text-[11px]">
                      {extraction.creditProfile.personalInfoOnReport.identityMismatchWarning}
                    </div>
                  </div>
                </div>
              )}
              {duplicatesCount > 0 && (
                <div className="flex items-center gap-2 text-amber-200 font-medium">
                  <CopyCheck className="w-4 h-4 text-[#F59E0B] shrink-0" />
                  <span>Duplicate Document Detection: {duplicatesCount} file(s) match an identical SHA-256 checksum already uploaded.</span>
                </div>
              )}
              {batchConflicts.map((cf, idx) => (
                <div key={idx} className="flex items-start gap-2 text-amber-200">
                  <ShieldAlert className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-amber-100">Conflicting {cf.label}:</strong>{' '}
                    Existing "<span className="font-mono">{cf.existingValue}</span>" ({cf.existingSource}) vs incoming "
                    <span className="font-mono">{cf.incomingValue}</span>" ({cf.incomingSource})
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Detailed Extracted Personal Credit Accounts / Negative Items / Inquiries Preview */}
          {(Boolean(extraction.creditProfile.debtAccounts?.length) ||
            Boolean(extraction.creditProfile.negativeItems?.length) ||
            Boolean(extraction.creditProfile.inquiries?.length) ||
            Boolean(extraction.creditProfile.personalInfoOnReport)) && (
            <div className="rounded-lg bg-canvas-base border border-[#D4AF6A]/30 p-4 space-y-3">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#D4AF6A]">
                <span>Extracted Personal Credit Breakdown Ready to Fill Client File</span>
                <span className="text-slate-400">
                  {extraction.creditProfile.debtAccounts?.length || 0} acct · {extraction.creditProfile.negativeItems?.length || 0} neg · {extraction.creditProfile.inquiries?.length || 0} inq
                </span>
              </div>
              {extraction.creditProfile.personalInfoOnReport && (
                <div className="text-[11px] text-slate-300 font-mono bg-surface-subtle rounded px-3 py-2 border border-white/[0.06]">
                  {[
                    extraction.creditProfile.personalInfoOnReport.fullName,
                    extraction.creditProfile.personalInfoOnReport.dateOfBirth ? `DOB ${extraction.creditProfile.personalInfoOnReport.dateOfBirth}` : null,
                    extraction.creditProfile.personalInfoOnReport.ssnLast4 ? `SSN ***-**-${extraction.creditProfile.personalInfoOnReport.ssnLast4}` : null,
                    extraction.creditProfile.personalInfoOnReport.currentAddress,
                    extraction.creditProfile.personalInfoOnReport.employers?.[0] ? `Employer: ${extraction.creditProfile.personalInfoOnReport.employers[0]}` : null,
                  ].filter(Boolean).join(' · ')}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                {(extraction.creditProfile.debtAccounts?.length ?? 0) > 0 && (
                  <div className="space-y-1">
                    <div className="font-mono uppercase text-[10px] text-emerald-300">Open / Debt Accounts ({extraction.creditProfile.debtAccounts!.length})</div>
                    <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                      {extraction.creditProfile.debtAccounts!.map((d, idx) => (
                        <div key={idx} className="flex items-center justify-between rounded bg-surface-subtle px-2.5 py-1 border border-white/[0.05]">
                          <span className="text-white truncate mr-2">{d.creditor} <span className="text-slate-500">({d.type.replace(/_/g, ' ')})</span></span>
                          <span className="font-mono text-emerald-300 shrink-0">${d.balance.toLocaleString()}{d.creditLimit ? ` / $${d.creditLimit.toLocaleString()}` : ''}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {((extraction.creditProfile.negativeItems?.length ?? 0) + (extraction.creditProfile.inquiries?.length ?? 0)) > 0 && (
                  <div className="space-y-1">
                    <div className="font-mono uppercase text-[10px] text-rose-300">Negative Items &amp; Inquiries ({(extraction.creditProfile.negativeItems?.length ?? 0) + (extraction.creditProfile.inquiries?.length ?? 0)})</div>
                    <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                      {[...(extraction.creditProfile.negativeItems || []), ...(extraction.creditProfile.inquiries || [])].map((n, idx) => (
                        <div key={idx} className="flex items-center justify-between rounded bg-surface-subtle px-2.5 py-1 border border-white/[0.05]">
                          <span className="text-white truncate mr-2">{n.creditor} <span className="text-rose-300">({n.type.replace(/_/g, ' ')})</span></span>
                          <span className="font-mono text-slate-300 shrink-0">{n.bureau}{n.balance !== undefined ? ` · $${n.balance.toLocaleString()}` : ''}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Area Checkboxes + Field Preview Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {(Object.keys(AREA_META) as AutoFillArea[]).map((area) => {
              const meta = AREA_META[area];
              const Icon = meta.icon;
              const items = detectedByArea(area);
              const hasContent =
                items.length > 0 ||
                (area === 'creditProfile' && Boolean(extraction.creditProfile.reportText));

              return (
                <div
                  key={area}
                  className={`rounded-lg border p-3.5 transition-colors ${
                    selectedAreas[area] && hasContent
                      ? 'bg-canvas-base border-[#D4AF6A]/45'
                      : 'bg-canvas-base/50 border-white/[0.07] opacity-75'
                  }`}
                >
                  <label className="flex items-start justify-between gap-2 cursor-pointer">
                    <div className="flex items-start gap-2.5">
                      <Icon className="w-4 h-4 text-[#D4AF6A] mt-0.5 shrink-0" />
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-white">{meta.label}</span>
                          <span
                            className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                              meta.group === 'Personal'
                                ? 'bg-sky-500/10 border-sky-500/30 text-sky-300'
                                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                            }`}
                          >
                            {meta.group}
                          </span>
                        </div>
                        <div className="text-[11px] text-lux-tertiary">{meta.description}</div>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={selectedAreas[area]}
                      disabled={!hasContent || applying || extracting}
                      onChange={() => toggleArea(area)}
                      className="mt-0.5 rounded border-white/25 bg-surface-elevated text-[#D4AF6A] focus:ring-[#D4AF6A]"
                    />
                  </label>

                  {items.length > 0 ? (
                    <div className="mt-2.5 pt-2.5 border-t border-white/[0.07] space-y-2">
                      {items.map((item, idx) => {
                        const conf = lookupConfidenceForField(item.field);
                        const curVal = (currentValues?.[item.field] || '').trim();
                        const hasDiff =
                          curVal !== '' && normDiffVal(curVal) !== normDiffVal(item.value);
                        const isChecked = Boolean(selectedFields[item.field]);
                        return (
                          <div
                            key={`${item.field}-${idx}`}
                            className={`rounded-md border px-2.5 py-2 text-[11px] space-y-1 ${
                              hasDiff
                                ? 'border-amber-500/35 bg-amber-500/5'
                                : 'border-white/[0.05] bg-white/[0.02]'
                            }`}
                          >
                            <label className="flex items-start justify-between gap-2 cursor-pointer">
                              <div className="flex items-start gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={applying || extracting}
                                  onChange={() => toggleField(item.field, area)}
                                  className="mt-0.5 rounded border-white/25 bg-surface-elevated text-[#D4AF6A] focus:ring-[#D4AF6A]"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-slate-300 font-medium">{item.label}</span>
                                    {hasDiff && (
                                      <span className="px-1.5 py-0.2 rounded text-[9px] font-mono bg-amber-500/20 text-amber-300 border border-amber-500/35">
                                        {isChecked ? 'Will Overwrite' : 'Diff Kept Current'}
                                      </span>
                                    )}
                                  </div>
                                  {conf && (
                                    <div className="flex items-center gap-1.5 text-[9px] font-mono text-slate-500">
                                      <span
                                        className={
                                          conf.tier === 'HIGH'
                                            ? 'text-[#10B981]'
                                            : 'text-[#F59E0B]'
                                        }
                                      >
                                        {conf.confidence}% {conf.tier}
                                      </span>
                                      <span>· src: {conf.sourceFileName}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-6 text-[10px] font-mono">
                              <div className="text-slate-400 truncate">
                                Current:{' '}
                                <span className={curVal ? 'text-slate-200' : 'text-slate-600'}>
                                  {curVal || '(empty)'}
                                </span>
                              </div>
                              <div className="text-slate-400 sm:text-right break-all">
                                Incoming:{' '}
                                <span className={hasDiff ? 'text-amber-300' : 'text-[#10B981]'}>
                                  {item.value}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="mt-2.5 pt-2 border-t border-white/[0.06] text-[11px] text-slate-500">
                      {hasContent ? 'Report text detected. Selected area will include the full extracted report text.' : 'No fields detected in this category.'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Missing Document Checklist + Field Source Attribution Summary */}
      {(mode === 'client' || mode === 'portal') && missingChecklist.length > 0 && (
        <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67] flex items-center gap-2">
              <CheckSquare className="w-4 h-4" />
              <span>Intelligent Document Checklist ({missingChecklist.filter((m) => m.present).length}/{missingChecklist.length} Collected)</span>
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {missingChecklist.map((item) => (
              <div
                key={item.key}
                className={`rounded-lg border p-3 text-xs flex items-start justify-between gap-2 ${
                  item.status === 'VERIFIED'
                    ? 'bg-[#10B981]/5 border-[#10B981]/30'
                    : item.present
                    ? 'bg-[#F59E0B]/5 border-[#F59E0B]/30'
                    : 'bg-[#09090B] border-white/[0.08]'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium text-[#F4F4F5] truncate">{item.label}</div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                    {item.present ? item.fileNames.join(', ') : item.required ? 'Required for underwriting' : 'Optional supporting file'}
                  </div>
                </div>
                <span
                  className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded shrink-0 ${
                    item.status === 'VERIFIED'
                      ? 'bg-[#10B981]/20 text-[#10B981]'
                      : item.present
                      ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                      : 'bg-white/[0.06] text-slate-400'
                  }`}
                >
                  {item.status}
                </span>
              </div>
            ))}
          </div>

          {Object.keys(fieldSources).length > 0 && (
            <div className="pt-3 border-t border-white/[0.06]">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-2">
                Field-Level Document Provenance ({Object.keys(fieldSources).length} tracked field(s))
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(fieldSources).map(([fieldKey, src]) => (
                  <span
                    key={fieldKey}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#09090B] border border-white/[0.08] text-[10px] font-mono text-slate-300"
                  >
                    <span className="text-[#D4AF67]">{fieldKey}</span>
                    <span className="text-slate-500">← {src.fileName} ({src.confidence}%)</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Existing Document Vault List (Client Dossier Mode) with Side-by-Side Viewer */}
      {(mode === 'client' || mode === 'portal') && existingDocuments.length > 0 && (
        <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Stored Document Vault ({existingDocuments.length})
            </h3>
            <span className="text-[10px] font-mono text-[#10B981] flex items-center gap-1">
              <Lock className="w-3 h-3" /> AES-256-GCM Encrypted & Auto-Redacted View
            </span>
          </div>
          <div className="space-y-2.5">
            {existingDocuments.map((doc) => {
              const isOpen = inspectDocId === doc.id;
              return (
                <div
                  key={doc.id}
                  className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3.5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-[#D4AF67] shrink-0" />
                        <span className="text-xs font-semibold text-[#F4F4F5] truncate">
                          {doc.fileName}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-elevated text-slate-300 border border-white/[0.08]">
                          {doc.bureauHint || doc.category}
                        </span>
                        {doc.parsedScore !== undefined && doc.parsedScore > 0 && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#D4AF67]/15 text-[#E4C484] border border-[#D4AF67]/30">
                            Score: {doc.parsedScore}
                          </span>
                        )}
                        <span className="text-[10px] font-mono text-slate-400">
                          {new Date(doc.uploadedAt).toLocaleDateString()}
                        </span>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                            doc.reviewStatus === 'VERIFIED'
                              ? 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30'
                              : doc.reviewStatus === 'CONFLICT'
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                              : 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30'
                          }`}
                        >
                          {doc.reviewStatus || 'NEEDS_REVIEW'}
                        </span>
                        {doc.isDuplicate && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            DUPLICATE
                          </span>
                        )}
                        <span className="text-[10px] font-mono text-slate-500">
                          {Math.max(1, Math.round(doc.sizeBytes / 1024))} KB
                        </span>
                      </div>
                      <p className="text-[11px] text-lux-secondary mt-1">{doc.summary}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {doc.appliedAreas.map((area) => (
                        <span
                          key={area}
                          className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/25"
                        >
                          {area}
                        </span>
                      ))}
                      <button
                        type="button"
                        onClick={() => void openSideBySideViewer(doc.id)}
                        className="text-[10px] font-mono px-2.5 py-1 rounded bg-[#D4AF67]/15 text-[#D4AF67] border border-[#D4AF67]/30 hover:bg-[#D4AF67]/25 flex items-center gap-1"
                      >
                        <Eye className="w-3 h-3" />
                        <span>{isOpen ? 'Hide Viewer' : 'Side-by-Side'}</span>
                      </button>
                      {doc.reviewStatus !== 'VERIFIED' && (
                        <button
                          type="button"
                          disabled={verifyBusyId === doc.id}
                          onClick={() => void verifyOrArchiveDoc(doc.id)}
                          className="text-[10px] font-mono px-2.5 py-1 rounded bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30 hover:bg-[#10B981]/25"
                        >
                          Verify
                        </button>
                      )}
                      {!doc.archived && (
                        <button
                          type="button"
                          disabled={verifyBusyId === doc.id}
                          onClick={() => void verifyOrArchiveDoc(doc.id, true)}
                          className="text-[10px] font-mono px-2 py-1 rounded bg-white/[0.05] text-slate-400 hover:text-slate-200 border border-white/[0.08]"
                          title="Archive document per retention policy"
                        >
                          <Archive className="w-3 h-3" />
                        </button>
                      )}
                      {onRemoveDocument && (
                        <button
                          type="button"
                          onClick={() => void onRemoveDocument(doc.id)}
                          className="text-[10px] font-mono px-2 py-1 rounded bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 border border-rose-500/25"
                          title="Remove document from vault"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Side-by-Side Redacted Document Text + Extracted Confidence Panel */}
                  {isOpen && (
                    <div className="pt-3 border-t border-white/[0.08] grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <div className="rounded-lg bg-[#141418] border border-white/[0.08] p-3">
                        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-2">
                          <span>Redacted Document Source</span>
                          {inspectPayload?.redactionCount > 0 && (
                            <span className="text-[#10B981]">
                              {inspectPayload.redactionCount} PII item(s) redacted
                            </span>
                          )}
                        </div>
                        {inspectLoading ? (
                          <div className="text-xs text-slate-400 py-4">Decrypting document…</div>
                        ) : (
                          <pre className="text-[11px] font-mono text-slate-300 whitespace-pre-wrap max-h-56 overflow-y-auto leading-relaxed">
                            {inspectPayload?.contentText || doc.redactedTextPreview || doc.extractedTextPreview || 'No text preview stored.'}
                          </pre>
                        )}
                      </div>
                      <div className="rounded-lg bg-[#141418] border border-white/[0.08] p-3 space-y-2">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-[#D4AF67]">
                          Extracted Fields & Confidence
                        </div>
                        {Object.keys(inspectPayload?.fieldConfidences || doc.fieldConfidences || {}).length === 0 ? (
                          <div className="text-xs text-slate-500">No individual field confidence entries recorded.</div>
                        ) : (
                          <div className="space-y-1.5">
                            {Object.values((inspectPayload?.fieldConfidences || doc.fieldConfidences || {}) as Record<string, any>).map((fc) => (
                              <div key={fc.field} className="flex items-center justify-between text-[11px] border-b border-white/[0.04] pb-1">
                                <span className="text-slate-400">{fc.label}</span>
                                <div className="flex items-center gap-2 font-mono">
                                  <span className="text-[#F4F4F5]">{fc.value}</span>
                                  <span className={fc.tier === 'HIGH' ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
                                    {fc.confidence}%
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
