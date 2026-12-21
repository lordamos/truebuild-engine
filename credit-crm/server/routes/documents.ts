import express from 'express';
import type { Client } from '../../shared/types/credit.js';
import {
  extractDocumentAutoFill,
  mergeDocumentAutoFills,
  normalizeBureauHint,
  normalizeDocumentCategoryHint,
  type UploadFileInput,
} from '../core/documentExtractor.js';
import { enrichAutoFillBatch } from '../core/documentIntelligence.js';

export const documentsRouter = express.Router();

export function normalizeUploadInputs(body: any): UploadFileInput[] {
  if (Array.isArray(body?.files) && body.files.length > 0) {
    return body.files.slice(0, 10).map((f: any) => ({
      fileName: String(f?.fileName || 'uploaded-document.txt'),
      mimeType: typeof f?.mimeType === 'string' ? f.mimeType : undefined,
      contentBase64: typeof f?.contentBase64 === 'string' ? f.contentBase64 : undefined,
      rawText: typeof f?.rawText === 'string' ? f.rawText : undefined,
      sizeBytes: typeof f?.sizeBytes === 'number' ? f.sizeBytes : undefined,
      categoryHint: normalizeDocumentCategoryHint(f?.categoryHint),
      bureauHint: normalizeBureauHint(f?.bureauHint),
    }));
  }

  if (body?.fileName || body?.contentBase64 || body?.rawText) {
    return [
      {
        fileName: String(body.fileName || 'uploaded-document.txt'),
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
        contentBase64: typeof body.contentBase64 === 'string' ? body.contentBase64 : undefined,
        rawText: typeof body.rawText === 'string' ? body.rawText : undefined,
        sizeBytes: typeof body.sizeBytes === 'number' ? body.sizeBytes : undefined,
        categoryHint: normalizeDocumentCategoryHint(body.categoryHint),
        bureauHint: normalizeBureauHint(body.bureauHint),
      },
    ];
  }

  return [];
}

/** Shared batch extraction helper for `/api/documents/extract` and client upload routes. */
export async function extractBatchFromBody(body: any, existingClient?: Client | null) {
  const inputs = normalizeUploadInputs(body);
  if (inputs.length === 0) {
    return null;
  }
  const useAi = body?.useAi !== false;
  const perFile = await Promise.all(inputs.map((input) => extractDocumentAutoFill(input, { useAi })));
  const mergedBatch = mergeDocumentAutoFills(perFile);
  return enrichAutoFillBatch(perFile, mergedBatch, inputs, existingClient);
}

// POST /api/documents/extract — extract, validate conflicts/duplicates, and merge structured auto-fill fields across 1..10 uploaded files
documentsRouter.post('/extract', async (req, res) => {
  try {
    const batch = await extractBatchFromBody(req.body);
    if (!batch) {
      return res.status(400).json({
        success: false,
        error: 'Provide at least one file (`files[]` or `fileName` + `contentBase64`/`rawText`).',
      });
    }
    return res.json({
      success: true,
      data: batch,
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Document extraction failed.',
    });
  }
});
