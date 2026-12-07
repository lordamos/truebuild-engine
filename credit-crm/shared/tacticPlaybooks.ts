import type { DisputeType } from './types/credit.js';

export interface TacticPlaybook {
  summary: string;
  checklist: string[];
}

export const TACTIC_PLAYBOOKS: Record<DisputeType, TacticPlaybook> = {
  FCRA_FORMAL_DISPUTE: {
    summary: 'Compare all three official reports side by side to attack mismatched dates, DOFD, balances, limits, or statuses.',
    checklist: [
      'Use full official reports (such as annualcreditreport.com) rather than summary monitoring apps alone',
      'Specify exact inaccurate fields, dates, or balances so the dispute is concrete rather than boilerplate',
      'Include legible photo ID and utility/address proof for bureau mailings and log USPS Certified tracking',
    ],
  },
  PERSONAL_INFO_SCRUB: {
    summary: 'Align personal details to a single clean name, current address, and active employer.',
    checklist: [
      'Ask active creditors to update address/details first (~2 weeks ahead) so they do not re-report stale addresses',
      'Include legible photo ID (driver license/passport) and proof of address/utility bill for bureau mailers',
      'Check for unwanted fraud alerts or consumer statements that can stall verification or reporting',
    ],
  },
  MIXED_FILE_CLEANUP: {
    summary: 'Separate mixed/merged data (similar names, family/household overlap, or wrong SSN/co-owner links).',
    checklist: [
      'Pull full official reports across all three bureaus to isolate unfamiliar names, addresses, or accounts',
      'Attach ID and address verification for bureau disputes and document exact mixed-file discrepancies',
    ],
  },
  SECONDARY_BUREAU_FREEZE: {
    summary: 'Target secondary/specialty agencies (LexisNexis, Innovis, ChexSystems, Early Warning, Clarity Services, NCTUE, MIB, SageStream/ARS).',
    checklist: [
      'Freeze or opt out where appropriate before disputing so background sources do not silently re-verify items',
      'Dispute inaccurate secondary entries directly (LexisNexis public/address records, Clarity installment/eviction, NCTUE utility/telecom)',
    ],
  },
  PRE_COLLECTION_VALIDATION: {
    summary: 'Catch fresh collections (especially under 30 days without prior notice) or collector soft pulls early.',
    checklist: [
      'Send debt validation to the collector directly (do NOT include driver license or utility bills with collector mail)',
      'Track response/cease-collection outcomes and archive USPS tracking before carrier expiration (~120 days)',
    ],
  },
  COLLECTOR_STATE_LICENSING: {
    summary: 'Challenge collector state licensing, debt-buyer authority, and contract / chain-of-title proof.',
    checklist: [
      'Verify whether the collector/debt buyer is licensed in the consumer state and holds chain-of-title/contract proof rather than bare invoices',
      'Keep a complete paper trail of validation letters, delivery receipts, and collector responses',
    ],
  },
  DEBT_VALIDATION: {
    summary: 'Demand original contract, full payment accounting, and verified chain of assignment under FDCPA / FCRA.',
    checklist: [
      'Send validation via trackable/certified mail and avoid enclosing unnecessary identity docs to third-party collectors',
      'Escalate unsubstantiated reporting with documented delivery proof after the response window closes',
    ],
  },
  PARTIAL_MOD_AUDIT: {
    summary: 'Audit items where a bureau changed fields instead of deleting or leaving them untouched.',
    checklist: [
      'Compare against the baseline snapshot to catch newly introduced inaccuracies or incomplete updates',
      'Schedule follow-up action promptly within a 7–14 day window after receiving the bureau response',
    ],
  },
  LATE_PAYMENT_REVERSAL: {
    summary: 'Aim to reverse an inaccurate late mark while preserving a positive, seasoned account rather than losing good history.',
    checklist: [
      'Check payment history vs. reported late status/dates for discrepancies before deciding to challenge',
      'Preserve positive account age when keeping a strong primary tradeline',
    ],
  },
  METHOD_OF_VERIFICATION: {
    summary: 'Demand Method of Verification (MOV) after a dispute comes back verified without clear verification proof.',
    checklist: [
      'Wait the required 30/45-day investigation clock and log exact delivery/response dates',
      'Include bureau ID/address proof and send via trackable/certified mail with USPS archival scheduled (105d buffer)',
    ],
  },
  REINSERTION_CHALLENGE: {
    summary: 'Challenge an item that reappeared after deletion and verify whether 5-business-day notice rules were followed.',
    checklist: [
      'Compare against the prior baseline/snapshot showing deletion',
      'Flag potential missing 5-day notice under 15 U.S.C. \u00a7 1681i(a)(5)(B) and launch a reinsertion challenge round',
    ],
  },
  INQUIRY_PERMISSIBLE_PURPOSE: {
    summary: 'Challenge hard inquiries not tied to an open account you want to keep by disputing permissible purpose.',
    checklist: [
      'Avoid disputing inquiries attached to open accounts you want to preserve',
      'Send permissible-purpose challenges to the bureau and/or furnisher directly (without sending ID/utility bills to creditors)',
    ],
  },
  PAY_FOR_DELETE: {
    summary: 'Negotiate written pay-for-delete or settlement terms on eligible collections when resolving a balance.',
    checklist: [
      'Confirm written deletion/removal terms before remitting funds and retain all payment and correspondence records',
    ],
  },
  GOODWILL_ADJUSTMENT: {
    summary: 'Request a discretionary goodwill adjustment on an isolated late mark for an otherwise clean open relationship.',
    checklist: [
      'Verify account is current with consistent recent on-time payments and keep tone concise and relationship-focused',
    ],
  },
  BBB_COMPLAINT: {
    summary: 'Pair a BBB complaint against the furnisher/collector with a targeted bureau dispute.',
    checklist: [
      'State clearly why the debt/reporting is unverified or lacks contract/liability basis',
      'Follow up on bureau reporting (starting with one bureau portal if appropriate) and log any removal or response',
    ],
  },
  CFPB_COMPLAINT: {
    summary: 'Submit a CFPB complaint after going through prior dispute rounds and holding documented evidence.',
    checklist: [
      'Complete prior dispute rounds and gather tracking numbers, delivery dates, and verification/response proof first',
      'Account for CFPB verification steps and response timelines while maintaining a unified paper trail',
    ],
  },
  AG_COMPLAINT: {
    summary: 'Escalate unresolved bureau/furnisher compliance issues to State Attorneys General (including bureau HQ/processing states).',
    checklist: [
      'Target the consumer state AG plus relevant bureau states (TX for Experian, GA for Equifax, IL/PA for TransUnion)',
      'Attach prior dispute rounds and certified delivery proof to build the escalation file',
    ],
  },
  FTC_COMPLAINT: {
    summary: 'File an FTC complaint alongside your documented paper trail when escalating unresolved reporting issues.',
    checklist: [
      'Retain copies of complaint submissions and supporting dispute/delivery records in the Step 4 Evidence Vault',
    ],
  },
  LEGAL_THREAT: {
    summary: 'Send a certified failure-to-comply / intent-to-sue notice after prior rounds and complaints if violations persist.',
    checklist: [
      'Send via USPS Certified Mail and archive delivery/tracking proof before carrier retention expires (~120 days)',
      'Organize round-by-round folders (ID/proof, letters, tracking, responses, complaints) for consumer attorney review',
    ],
  },
};
