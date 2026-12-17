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
} from 'lucide-react';
import type {
  AutoFillArea,
  ClientDocumentRecord,
  DocumentAutoFillPayload,
} from '../types/credit';

const API = '/api';

const AREA_META: Record<
  AutoFillArea,
  { label: string; description: string; icon: any }
> = {
  identity: {
    label: 'Guarantor Identity & Address',
    description: 'Name, email, phone, street address, city, state, ZIP',
    icon: User,
  },
  business: {
    label: 'Business Entity & EIN',
    description: 'Legal LLC/Corp name, EIN, formation state/year, NAICS, bank & revenue',
    icon: Building2,
  },
  creditProfile: {
    label: 'Credit Scores & Derogatories',
    description: 'Tri-bureau scores, negative items, debt accounts & full report text',
    icon: CreditCard,
  },
  serviceConnections: {
    label: 'Credit Monitoring Provider',
    description: 'Detected SmartCredit, IdentityIQ, MyFreeScoreNow, or Experian connection',
    icon: ShieldCheck,
  },
};

export interface DocumentAutoFillPanelProps {
  mode: 'onboarding' | 'client' | 'intake';
  clientId?: string;
  intakeToken?: string;
  existingDocuments?: ClientDocumentRecord[];
  compact?: boolean;
  onApplyExtraction?: (
    extraction: DocumentAutoFillPayload,
    selectedAreas: AutoFillArea[],
    files: ClientDocumentRecord[]
  ) => void | Promise<void>;
  onClientUpdated?: (updatedClient: any) => void;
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
  compact = false,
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
  const [selectedAreas, setSelectedAreas] = useState<Record<AutoFillArea, boolean>>({
    identity: true,
    business: true,
    creditProfile: true,
    serviceConnections: true,
  });

  const handleFiles = async (fileList: FileList | File[]) => {
    if (busyRef.current) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setError('');
    setSuccessMsg('');
    // Never allow an old extraction preview to be applied after a failed new upload.
    setExtraction(null);
    setUploadedFiles([]);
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
      const encoded = await Promise.all(files.map(readFileAsBase64));
      const endpoint =
        mode === 'client' && clientId
          ? `${API}/clients/${clientId}/documents/extract`
          : mode === 'intake' && intakeToken
          ? `${API}/clients/intake/${intakeToken}/extract-document`
          : `${API}/documents/extract`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: encoded }),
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
          },
          business: {},
          creditProfile: {
            scores: d.scores || {},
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
        setUploadedFiles(d.files || []);
        setExtraction(intakePayload);
        await onApplyExtraction?.(intakePayload, ['identity', 'creditProfile'], d.files || []);
        setSuccessMsg(
          `Read ${files.length} document(s) and auto-filled ${
            d.reportText ? `${d.reportText.length.toLocaleString()} characters of report text` : 'available intake fields'
          }.`
        );
        return;
      }

      const merged: DocumentAutoFillPayload = json.data.merged;
      const docs: ClientDocumentRecord[] = json.data.files || [];
      setExtraction(merged);
      setUploadedFiles(docs);

      // Enable areas that have detected data by default
      const areasWithData = new Set(merged.detectedFields.map((f) => f.area));
      if (merged.creditProfile.reportText) areasWithData.add('creditProfile');
      setSelectedAreas({
        identity: areasWithData.has('identity'),
        business: areasWithData.has('business'),
        creditProfile: areasWithData.has('creditProfile'),
        serviceConnections: areasWithData.has('serviceConnections'),
      });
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

  const applySelected = async () => {
    if (!extraction || busyRef.current) return;
    const chosen = (Object.keys(selectedAreas) as AutoFillArea[]).filter((a) => selectedAreas[a]);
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
            : 'Document recorded in client vault.'
        );
        onClientUpdated?.(json.data.client);
      } else {
        await onApplyExtraction?.(extraction, chosen, uploadedFiles);
        setSuccessMsg(
          `Auto-filled ${extraction.detectedFields.filter((f) => chosen.includes(f.area)).length} detected field(s) into form.`
        );
      }
      setExtraction(null);
      setUploadedFiles([]);
    } catch (err: any) {
      setError(err?.message || 'Failed to apply auto-fill.');
    } finally {
      busyRef.current = false;
      setApplying(false);
    }
  };

  const detectedByArea = (area: AutoFillArea) =>
    (extraction?.detectedFields || []).filter((f) => f.area === area);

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
                Upload up to 10 documents (15 MB each, 17 MB total). {mode === 'intake' ? 'Detected name and report text will populate your intake form for review.' : 'Review detected fields before applying them to a client file.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={extracting || applying}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#D4AF6A] hover:bg-[#E4C484] disabled:opacity-50 text-[#08090C] font-semibold px-4 py-2.5 text-xs shrink-0 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{extracting ? 'Extracting…' : 'Choose Files'}</span>
          </button>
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
              <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-[#D4AF6A]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Document Reader Results</span>
              </div>
              <h3 className="text-sm font-semibold text-white mt-0.5">
                {uploadedFiles.length} document(s) read · {extraction.detectedFields.length} field(s) extracted
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={applying || extracting} onClick={() => { setExtraction(null); setUploadedFiles([]); setError(''); }} className="px-3 py-2 text-sm font-medium text-lux-secondary hover:text-white rounded-lg border border-white/[0.12]">Discard preview</button>
            <button
              type="button"
              onClick={applySelected}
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
                  : mode === 'client'
                  ? 'Save & Auto-Fill Selected Areas'
                  : 'Apply Selected Fields to Form'}
              </span>
            </button>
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

          {/* Uploaded File Badges */}
          {uploadedFiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {uploadedFiles.map((doc) => (
                <span
                  key={doc.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-canvas-base border border-white/[0.1] text-[11px] text-slate-200 font-mono"
                >
                  <FileText className="w-3 h-3 text-[#D4AF6A]" />
                  <span>{doc.fileName}</span>
                  <span className="text-slate-500">· {doc.category}</span>
                </span>
              ))}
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
                        <div className="text-xs font-semibold text-white">{meta.label}</div>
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
                    <div className="mt-2.5 pt-2.5 border-t border-white/[0.07] space-y-1">
                      {items.map((item, idx) => (
                        <div
                          key={`${item.field}-${idx}`}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="text-slate-400">{item.label}</span>
                          <span className="font-mono text-emerald-300 break-all text-right max-w-[60%]">
                            {item.value}
                          </span>
                        </div>
                      ))}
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

      {/* Existing Document Vault List (Client Dossier Mode) */}
      {mode === 'client' && existingDocuments.length > 0 && (
        <div className="rounded-xl bg-surface-subtle border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-mono uppercase tracking-wider text-[#D4AF6A]">
              Stored Document Vault ({existingDocuments.length})
            </h3>
          </div>
          <div className="space-y-2">
            {existingDocuments.map((doc) => (
              <div
                key={doc.id}
                className="rounded-lg bg-canvas-base border border-white/[0.08] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileText className="w-3.5 h-3.5 text-[#D4AF6A] shrink-0" />
                    <span className="text-xs font-semibold text-white truncate">
                      {doc.fileName}
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-elevated text-slate-300 border border-white/[0.08]">
                      {doc.category}
                    </span>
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
                      className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/25"
                    >
                      {area}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
