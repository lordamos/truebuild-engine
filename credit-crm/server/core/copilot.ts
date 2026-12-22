import { v4 as uuidv4 } from 'uuid';
import type {
  Client,
  CopilotAnswer,
  CopilotRecommendation,
} from '../../shared/types/credit.js';
import { inferApprovalStatus, inferLifecycleStage } from '../../shared/disputeLifecycle.js';
import { groupTradelinesByBureau, negativeItemsToBureauRows } from '../../shared/threeBureauComparator.js';
import {
  computeMissingDocumentChecklist,
  findSupportingDocumentsForCreditor,
} from './documentIntelligence.js';
import { redactSensitiveText } from './security.js';
import { isPlaceholderValue } from './envConfig.js';
import {
  callNvidiaChatWithFallback,
  callOpenRouterChatWithFallback,
} from './documentExtractor.js';

function buildDeterministicAnalysis(client: Client, question: string): CopilotAnswer {
  const qLow = question.toLowerCase();
  const negItems = client.creditProfile?.negativeItems || [];
  const bureauRows = negativeItemsToBureauRows(negItems, client.fcraSession?.discrepanciesAudited || []);
  const grouped = groupTradelinesByBureau(bureauRows, false);
  const discrepancies = grouped.filter((g) => g.discrepancies.length > 0);
  const checklist = computeMissingDocumentChecklist(client);
  const missingDocs = checklist.filter((c) => !c.present);
  const unresolvedConflicts = (client.documents || [])
    .flatMap((d) => d.conflicts || [])
    .filter((cf) => !cf.resolved);

  const disputes = (client.disputes || []).filter((d) => d.status !== 'DELETED');
  const pendingApproval = disputes.filter((d) => d.status === 'DRAFT' && inferApprovalStatus(d) === 'PENDING_APPROVAL');
  const awaitingResponse = disputes.filter((d) => d.status === 'SENT');
  const nowMs = Date.now();
  const overdueDisputes = awaitingResponse.filter((d) => d.sentAt && Math.floor((nowMs - new Date(d.sentAt).getTime()) / 86400000) > 30);

  const scoreHistory = client.creditProfile?.scoreHistory || [];
  const citations: CopilotAnswer['citations'] = [];
  const recommendations: CopilotRecommendation[] = [];
  const sections: string[] = [];

  const asksAll = !/personal|credit|utiliz|debt|account|limit|inquir|age|inaccurate|missing|changed|previous|awaiting|response|evidence|support|next|action/.test(qLow);

  if (asksAll || /personal|credit|utiliz|debt|account|limit|inquir|age|score|summary|analyz/.test(qLow)) {
    const cp = client.creditProfile;
    const debts = cp?.debtAccounts || [];
    const cards = debts.filter((d) => d.type === 'CREDIT_CARD');
    const cardLimit = cp?.totalAvailableCredit ?? cards.reduce((s, c) => s + (c.creditLimit ?? 0), 0);
    const totalDebt = cp?.totalDebt ?? debts.reduce((s, d) => s + (d.balance || 0), 0);
    const utilPct = cp?.currentUtilization ?? (cardLimit > 0 ? Math.round((cards.reduce((s, c) => s + c.balance, 0) / cardLimit) * 100) : 0);
    const oldestMos = cp?.oldestAccountAge || 0;
    const inqCount = cp?.numberOfInquiries ?? negItems.filter((n) => n.type === 'INQUIRY').length;
    const pi = cp?.personalInfoOnReport;
    sections.push(
      `Personal Credit Profile & Tradelines: EQ ${cp?.currentScores?.equifax ?? 'N/A'} | EX ${cp?.currentScores?.experian ?? 'N/A'} | TU ${cp?.currentScores?.transunion ?? 'N/A'} (Target ${cp?.targetScore || 750}). Revolving Utilization: ${utilPct}% ($${totalDebt.toLocaleString()} total debt / $${cardLimit.toLocaleString()} limit) · ${debts.length} active/positive account(s) · ${inqCount} hard inquiry(ies)${oldestMos > 0 ? ` · Oldest account ${Math.floor(oldestMos / 12)}y ${oldestMos % 12}m` : ''}.${
        pi?.currentAddress || pi?.dateOfBirth || pi?.ssnLast4
          ? `\nReport Personal Info: ${[pi.fullName, pi.dateOfBirth ? `DOB ${pi.dateOfBirth}` : null, pi.ssnLast4 ? `SSN ***-**-${pi.ssnLast4}` : null, pi.currentAddress].filter(Boolean).join(' | ')}`
          : ''
      }${
        debts.length > 0
          ? `\nKey Accounts: ${debts.slice(0, 6).map((d) => `${d.creditor} (${d.type}, Bal $${d.balance.toLocaleString()}${d.creditLimit ? ` / Lim $${d.creditLimit.toLocaleString()}` : ''})`).join('; ')}`
          : ''
      }`
    );
  }

  if (asksAll || /inaccurate|investigat|discrepanc|negative|error|collection|charge/.test(qLow)) {
    if (negItems.length === 0) {
      sections.push('Inaccurate Items: No derogatory tradelines or cross-bureau contradictions have been parsed on this client yet.');
    } else {
      sections.push(
        `Inaccurate Items (${negItems.length} negative item(s), ${discrepancies.length} cross-bureau discrepancy group(s)):`
      );
      for (const grp of grouped.slice(0, 6)) {
        const mismatchText =
          grp.discrepancies.length > 0
            ? `Cross-bureau mismatch on ${grp.discrepancies.map((d) => d.label).join(', ')} (15 U.S.C. § 1681e(b))`
            : `Single/consistent bureau reporting requiring 15 U.S.C. § 1681i verification`;
        sections.push(`• ${grp.furnisherName} (${grp.itemCategory}): ${mismatchText}`);
        citations.push({ type: 'DISCREPANCY', label: `${grp.furnisherName} (${grp.discrepancies.length} discrepancies)`, refId: grp.groupKey });
      }
      if (disputes.length === 0) {
        recommendations.push({
          id: `rec-stage-disputes-${uuidv4().slice(0, 6)}`,
          actionType: 'STAGE_DISPUTES',
          title: 'Draft FCRA Bureau Dispute Letters',
          description: `Prepare customized Round 1 dispute drafts for ${negItems.length} negative item(s) for administrator review.`,
          requiresHumanApproval: true,
        });
      }
    }
  }

  if (asksAll || /missing|document|upload|checklist|conflict/.test(qLow)) {
    const reqMissing = missingDocs.filter((m) => m.required);
    if (missingDocs.length === 0 && unresolvedConflicts.length === 0) {
      sections.push('Document Readiness: All checklist documents are present with zero conflicting fields.');
    } else {
      if (missingDocs.length > 0) {
        sections.push(
          `Missing Documents (${reqMissing.length} required, ${missingDocs.length - reqMissing.length} optional): ${missingDocs
            .map((m) => `${m.label}${m.required ? ' [Required]' : ''}`)
            .join('; ')}`
        );
        for (const m of missingDocs.slice(0, 4)) {
          citations.push({ type: 'DOCUMENT', label: `Missing: ${m.label}` });
        }
        recommendations.push({
          id: `rec-req-doc-${uuidv4().slice(0, 6)}`,
          actionType: 'REQUEST_DOCUMENT',
          title: `Request ${missingDocs[0].label} via Client Portal`,
          description: 'Post a secure document request message to the client portal checklist.',
          requiresHumanApproval: true,
          payload: { missingCategory: missingDocs[0].key, label: missingDocs[0].label },
        });
      }
      if (unresolvedConflicts.length > 0) {
        sections.push(
          `Conflicting Document Values (${unresolvedConflicts.length}): ${unresolvedConflicts
            .map((c) => `${c.label}: "${c.existingValue}" (${c.existingSource}) vs "${c.incomingValue}" (${c.incomingSource})`)
            .join('; ')}`
        );
      }
    }
  }

  if (asksAll || /chang|previous|score|delta|trend|history/.test(qLow)) {
    const cur = client.creditProfile?.currentScores || {};
    if (scoreHistory.length >= 2) {
      const prev = scoreHistory[scoreHistory.length - 2];
      const latest = scoreHistory[scoreHistory.length - 1];
      const fmtDelta = (label: string, a: number | null | undefined, b: number | null | undefined) => {
        if (!a || !b) return `${label}: ${b ?? 'N/A'}`;
        const d = b - a;
        return `${label}: ${b} (${d >= 0 ? '+' : ''}${d} vs ${prev.date})`;
      };
      sections.push(
        `Report Changes Since ${prev.date}: ${[
          fmtDelta('Equifax', prev.equifax, latest.equifax),
          fmtDelta('Experian', prev.experian, latest.experian),
          fmtDelta('TransUnion', prev.transunion, latest.transunion),
        ].join(' | ')}`
      );
      citations.push({ type: 'SCORE', label: `Snapshot diff ${prev.date} -> ${latest.date}` });
    } else {
      sections.push(
        `Current Baseline Scores: EQ ${cur.equifax || 'N/A'} | EX ${cur.experian || 'N/A'} | TU ${cur.transunion || 'N/A'}. Upload an updated report snapshot to track report-over-report deltas.`
      );
    }
  }

  if (asksAll || /await|response|deadline|overdue|status|dispute/.test(qLow)) {
    if (awaitingResponse.length === 0 && pendingApproval.length === 0) {
      sections.push('Dispute Queue: No active disputes are currently awaiting bureau responses or approval.');
    } else {
      if (pendingApproval.length > 0) {
        sections.push(
          `Awaiting Human Admin Approval (${pendingApproval.length}): ${pendingApproval.map((d) => `${d.bureau} Round ${d.roundNumber || 1}`).join(', ')}.`
        );
        recommendations.push({
          id: `rec-approve-${uuidv4().slice(0, 6)}`,
          actionType: 'PREPARE_APPROVAL',
          title: `Review & Approve ${pendingApproval.length} Pending Dispute Draft(s)`,
          description: 'Human administrator sign-off unlocks Certified Mail dispatch.',
          requiresHumanApproval: true,
        });
      }
      if (awaitingResponse.length > 0) {
        sections.push(
          `Awaiting Bureau Responses (${awaitingResponse.length}, ${overdueDisputes.length} overdue >30d): ${awaitingResponse
            .map((d) => `${d.bureau} (${inferLifecycleStage(d)}${d.sentAt ? `, sent ${d.sentAt.split('T')[0]}` : ''})`)
            .join(', ')}.`
        );
        for (const d of awaitingResponse) {
          citations.push({ type: 'DISPUTE', label: `${d.bureau} (${d.trackingNumber || d.id.slice(0, 8)})`, refId: d.id });
        }
        if (overdueDisputes.length > 0) {
          recommendations.push({
            id: `rec-followup-${uuidv4().slice(0, 6)}`,
            actionType: 'LOG_FOLLOWUP',
            title: `Schedule Round Escalation / CFPB Notice for ${overdueDisputes.length} Overdue Bureau(s)`,
            description: '30-day statutory reinvestigation window exceeded.',
            requiresHumanApproval: true,
          });
        }
      }
    }
  }

  if (asksAll || /evidence|support|proof|exhibits/.test(qLow)) {
    if (disputes.length === 0) {
      const vaultDocs = (client.documents || []).filter((d) => !d.archived);
      sections.push(
        `Supporting Evidence: ${vaultDocs.length} uploaded document(s) in vault (${client.fcraSession?.evidenceFiles?.length || 0} FCRA exhibit(s)) ready to link once disputes are drafted.`
      );
    } else {
      const evLines = disputes.map((d) => {
        const linkedDocs = findSupportingDocumentsForCreditor(client, '', d.bureau);
        const fcraCount = (client.fcraSession?.evidenceFiles || []).filter((e) => !e.bureau || e.bureau === d.bureau).length;
        return `• ${d.bureau} (${d.id.slice(0, 8)}): ${linkedDocs.length} dossier doc(s) [${linkedDocs.map((ld) => ld.fileName).join(', ') || 'Needs ID/Utility upload'}], ${fcraCount} FCRA receipt(s)/exhibits`;
      });
      sections.push(`Supporting Evidence By Dispute:\n${evLines.join('\n')}`);
    }
  }

  if (asksAll || /next|recommend|should|plan|priority/.test(qLow)) {
    const nextSteps: string[] = [];
    if (unresolvedConflicts.length > 0) nextSteps.push(`1. Resolve ${unresolvedConflicts.length} conflicting document field(s) before filing.`);
    if (pendingApproval.length > 0) nextSteps.push(`${nextSteps.length + 1}. Admin approve ${pendingApproval.length} drafted dispute letter(s).`);
    else if (negItems.length > 0 && disputes.length === 0) nextSteps.push(`${nextSteps.length + 1}. Generate custom FCRA dispute drafts for ${negItems.length} derogatory item(s).`);
    if (overdueDisputes.length > 0) nextSteps.push(`${nextSteps.length + 1}. Escalate ${overdueDisputes.length} overdue bureau reinvestigation(s) to CFPB/MOV.`);
    if (missingDocs.some((m) => m.required)) nextSteps.push(`${nextSteps.length + 1}. Collect missing required doc(s): ${missingDocs.filter((m) => m.required).map((m) => m.label).join(', ')}.`);
    if (nextSteps.length === 0) nextSteps.push('1. Dossier is in healthy standing; advance funding readiness or schedule next 45-day portal check-in.');
    sections.push(`Next Recommended Action (Requires Human Approval):\n${nextSteps.join('\n')}`);
  }

  return {
    question,
    answer: sections.join('\n\n'),
    model: 'truebuild-forensic-rules-v2',
    generatedAt: new Date().toISOString(),
    redactedForExternalLlm: true,
    citations,
    recommendations,
  };
}

export async function answerClientCopilotQuestion(client: Client, question: string): Promise<CopilotAnswer> {
  const cleanQ = String(question || '').trim() || 'What is the next recommended action?';
  const base = buildDeterministicAnalysis(client, cleanQ);

  // Prefer OPENROUTER_API_KEY when configured, falling back cleanly to NVIDIA_API_KEY and deterministic analysis
  const redactedContext = redactSensitiveText(base.answer).redacted;
  const systemPrompt =
    'You are the TrueBuild 2.0 AI Credit Operations Copilot. Answer strictly using the verified redacted dossier summary provided. Be concise, cite exact bureau/document facts, never invent data, and note that actions require human approval.';
  const userPrompt = `Question: ${redactSensitiveText(cleanQ).redacted}\n\nVerified Redacted Dossier Context:\n${redactedContext}`;

  const openrouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openrouterKey && !isPlaceholderValue(openrouterKey)) {
    try {
      const { rawContent, modelUsed } = await callOpenRouterChatWithFallback({
        apiKey: openrouterKey,
        preferredModel: process.env.OPENROUTER_TEXT_MODEL || process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash',
        isVision: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.2,
        maxTokens: 450,
        timeoutMs: 10000,
      });
      const aiText = rawContent.trim();
      if (aiText) {
        return {
          ...base,
          answer: aiText,
          model: `openrouter-${modelUsed.replace(/\//g, '-')}`,
          redactedForExternalLlm: true,
        };
      }
    } catch {
      // Fall through cleanly to NVIDIA or deterministic grounded response
    }
  }

  // Fallback to NVIDIA_API_KEY if configured
  const nvidiaApiKey = process.env.NVIDIA_API_KEY?.trim();
  if (nvidiaApiKey && !isPlaceholderValue(nvidiaApiKey)) {
    try {
      const { rawContent, modelUsed } = await callNvidiaChatWithFallback({
        apiKey: nvidiaApiKey,
        preferredModel: process.env.NVIDIA_TEXT_MODEL || 'meta/llama-3.3-70b-instruct',
        isVision: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.2,
        maxTokens: 450,
        timeoutMs: 10000,
      });
      const aiText = rawContent.trim();
      if (aiText) {
        return {
          ...base,
          answer: aiText,
          model: `nvidia-${modelUsed.replace(/\//g, '-')}`,
          redactedForExternalLlm: true,
        };
      }
    } catch {
      // Deterministic grounded response always succeeds cleanly as fallback
    }
  }

  return base;
}
