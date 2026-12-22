// ============================================================
// CREDIT ACCELERATION CRM – Complete TypeScript Type System
// ============================================================

export type PipelineStage =
  | 'NEW'
  | 'DOCS_VERIFIED'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'INVOICE_SENT'
  | 'PAID'
  | 'DISPUTE_ACTIVE'
  | 'POST_CARE'
  | 'CLOSED';

export type PricingPlan = 'A' | 'B';

export type AgentId =
  | 'COMPREHENSIVE_AUDIT'
  | 'ROADMAP_90_DAY'
  | 'DEBT_OPTIMIZER'
  | 'DISPUTE_LETTER'
  | 'GOODWILL_LETTER'
  | 'INQUIRY_MINIMIZER'
  | 'SECONDARY_FREEZE'
  | 'CREDIT_GROWTH'
  // ── 5-Prompt Business Underwriting & Funding Readiness Engine ──
  | 'BIZ_FORMATION_EIN'
  | 'BIZ_ADDRESS_FOOTPRINT'
  | 'BIZ_NAICS_CLASSIFICATION'
  | 'BIZ_COMMINGLING_FINANCES'
  | 'BIZ_FUNDING_READINESS'
  // ── FCRA Tri-Bureau Discrepancy & Statutory Action Engine ──
  | 'FCRA_STATUTORY_AUDIT';

export type AddressType =
  | 'BRICK_AND_MORTAR'
  | 'EXECUTIVE_SUITE'
  | 'VIRTUAL_OFFICE'
  | 'HOME_ADDRESS'
  | 'CMRA_UPS_BOX';

export type ReadinessVerdict = 'READY' | 'NEEDS_ATTENTION' | 'FIX_BEFORE_APPLYING';

export interface BusinessProfile {
  formationState?: string;
  formationYear?: number;
  entityType?: 'LLC' | 'C-Corp' | 'S-Corp' | 'Sole Proprietor' | 'Partnership';
  operatingAgreementFiled?: boolean;
  activeGoodStanding?: boolean;
  einLetterStatus?: 'VERIFIED_CP575' | 'VERIFIED_147C' | 'ONLINE_CONFIRMATION' | 'UNVERIFIED';
  ownershipPercentage?: number;
  addressType?: AddressType;
  dedicatedSuiteNumber?: string;
  websiteUrl?: string;
  businessEmail?: string;
  businessPhone?: string;
  has411Listing?: boolean;
  hasGoogleBusinessProfile?: boolean;
  actualOperationsDescription?: string;
  currentNaicsCode?: string;
  hasDedicatedBusinessBank?: boolean;
  businessBankName?: string;
  monthsInBusiness?: number;
  averageMonthlyRevenue?: number;
  comminglingDetected?: boolean;
  comminglingNotes?: string;
}

export type AgentStatus = 'PENDING' | 'RUNNING' | 'COMPLETE' | 'ERROR';

export interface AgentResult {
  agentId: AgentId;
  status: AgentStatus;
  title: string;
  output: string;
  generatedAt?: string;
  letters?: DisputeLetter[];
  verdict?: ReadinessVerdict;
}

export type DisputeType =
  | 'FCRA_FORMAL_DISPUTE'
  | 'PERSONAL_INFO_SCRUB'
  | 'MIXED_FILE_CLEANUP'
  | 'SECONDARY_BUREAU_FREEZE'
  | 'PRE_COLLECTION_VALIDATION'
  | 'COLLECTOR_STATE_LICENSING'
  | 'DEBT_VALIDATION'
  | 'PARTIAL_MOD_AUDIT'
  | 'LATE_PAYMENT_REVERSAL'
  | 'METHOD_OF_VERIFICATION'
  | 'REINSERTION_CHALLENGE'
  | 'INQUIRY_PERMISSIBLE_PURPOSE'
  | 'PAY_FOR_DELETE'
  | 'GOODWILL_ADJUSTMENT'
  | 'BBB_COMPLAINT'
  | 'CFPB_COMPLAINT'
  | 'AG_COMPLAINT'
  | 'FTC_COMPLAINT'
  | 'LEGAL_THREAT';

export type DisputeChannel =
  | 'USPS_CERTIFIED'
  | 'USPS_MAIL'
  | 'DIRECT_FURNISHER'
  | 'BUREAU_PORTAL'
  | 'REGULATOR_COMPLAINT'
  | 'SECONDARY_AGENCY';

export const DISPUTE_ANGLE_META: Record<
  DisputeType,
  { label: string; statutoryBasis: string; defaultChannel: DisputeChannel }
> = {
  FCRA_FORMAL_DISPUTE: {
    label: 'Factual & Cross-Bureau Dispute',
    statutoryBasis: '15 U.S.C. § 1681i / § 1681e(b)',
    defaultChannel: 'USPS_CERTIFIED',
  },
  PERSONAL_INFO_SCRUB: {
    label: 'Personal Info Scrub & Creditor Alignment',
    statutoryBasis: '15 U.S.C. § 1681e(b) Identity Hygiene',
    defaultChannel: 'USPS_CERTIFIED',
  },
  MIXED_FILE_CLEANUP: {
    label: 'Mixed / Merged File Separation',
    statutoryBasis: '15 U.S.C. § 1681e(b) File Isolation',
    defaultChannel: 'USPS_CERTIFIED',
  },
  SECONDARY_BUREAU_FREEZE: {
    label: 'Secondary / Specialty Bureau Freeze & Opt-Out',
    statutoryBasis: '15 U.S.C. § 1681c-1 / § 1681j',
    defaultChannel: 'SECONDARY_AGENCY',
  },
  PRE_COLLECTION_VALIDATION: {
    label: 'Fresh / Pre-Collection Validation',
    statutoryBasis: '15 U.S.C. § 1692g (FDCPA § 809)',
    defaultChannel: 'DIRECT_FURNISHER',
  },
  COLLECTOR_STATE_LICENSING: {
    label: 'Collector State Licensing & Chain-of-Title Audit',
    statutoryBasis: '15 U.S.C. § 1692e / § 1692g',
    defaultChannel: 'DIRECT_FURNISHER',
  },
  DEBT_VALIDATION: {
    label: 'Debt Validation & Chain of Title',
    statutoryBasis: '15 U.S.C. § 1692g / § 1681s-2(b)',
    defaultChannel: 'USPS_CERTIFIED',
  },
  PARTIAL_MOD_AUDIT: {
    label: 'Partial Modification Follow-Up Audit',
    statutoryBasis: '15 U.S.C. § 1681i(a)(5)',
    defaultChannel: 'USPS_CERTIFIED',
  },
  LATE_PAYMENT_REVERSAL: {
    label: 'Late Payment Reversal (Preserve Positive Age)',
    statutoryBasis: '15 U.S.C. § 1681s-2(b)',
    defaultChannel: 'DIRECT_FURNISHER',
  },
  METHOD_OF_VERIFICATION: {
    label: 'Method of Verification (MOV)',
    statutoryBasis: '15 U.S.C. § 1681i(a)(6)(B)(iii) & (a)(7)',
    defaultChannel: 'USPS_CERTIFIED',
  },
  REINSERTION_CHALLENGE: {
    label: 'Reinsertion Challenge (5-Day Notice)',
    statutoryBasis: '15 U.S.C. § 1681i(a)(5)(B)',
    defaultChannel: 'USPS_CERTIFIED',
  },
  INQUIRY_PERMISSIBLE_PURPOSE: {
    label: 'Unattached Inquiry (Permissible Purpose)',
    statutoryBasis: '15 U.S.C. § 1681b',
    defaultChannel: 'USPS_CERTIFIED',
  },
  PAY_FOR_DELETE: {
    label: 'Pay-for-Delete Settlement Offer',
    statutoryBasis: 'Conditional Collection Deletion Agreement',
    defaultChannel: 'DIRECT_FURNISHER',
  },
  GOODWILL_ADJUSTMENT: {
    label: 'Goodwill Late-Payment Adjustment',
    statutoryBasis: 'Creditor Discretionary Courtesy Review',
    defaultChannel: 'DIRECT_FURNISHER',
  },
  BBB_COMPLAINT: {
    label: 'BBB Complaint + Bureau Escalation',
    statutoryBasis: 'Furnisher / Collector Accountability',
    defaultChannel: 'REGULATOR_COMPLAINT',
  },
  CFPB_COMPLAINT: {
    label: 'CFPB Complaint (With Evidence Trail)',
    statutoryBasis: '15 U.S.C. § 1681i / Dodd-Frank § 1034',
    defaultChannel: 'REGULATOR_COMPLAINT',
  },
  AG_COMPLAINT: {
    label: 'State Attorney General Complaint',
    statutoryBasis: 'State UDAP & FCRA Parallel Enforcement',
    defaultChannel: 'REGULATOR_COMPLAINT',
  },
  FTC_COMPLAINT: {
    label: 'FTC Complaint Filing',
    statutoryBasis: 'FTC Act § 5 / 15 U.S.C. § 1681s',
    defaultChannel: 'REGULATOR_COMPLAINT',
  },
  LEGAL_THREAT: {
    label: 'Failure-to-Comply / Intent to Sue Notice',
    statutoryBasis: '15 U.S.C. § 1681n & § 1681o',
    defaultChannel: 'USPS_CERTIFIED',
  },
};

export interface DisputeLetter {
  id: string;
  clientId: string;
  type: DisputeType;
  channel?: DisputeChannel;
  roundNumber?: number;
  bureau?: 'Equifax' | 'Experian' | 'TransUnion';
  creditor?: string;
  accountName?: string;
  accountNumber?: string;
  content: string;
  status: 'DRAFT' | 'SENT' | 'RESPONDED' | 'DELETED';
  deadline?: string; // 30-day FCRA deadline
  createdAt: string;
  sentAt?: string;
  // LetterStream Dispatch Fields
  letterstreamJobId?: string;
  trackingNumber?: string;
  certifiedMailStatus?: string;
  mailingCost?: number;
  deliveryType?: 'CERTIFIED_ERR' | 'CERTIFIED_RR' | 'FIRST_CLASS';
  recipientAddress?: {
    name: string;
    address: string;
    city: string;
    state: string;
    zip: string;
  };
}

export type EmailStage =
  | 'WELCOME'
  | 'DOCS_VERIFIED'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'PAYMENT_CONFIRMED'
  | 'OVERDUE_48H'
  | 'POST_CARE_45DAY'
  | 'LETTERS_READY'
  | 'DISPUTE_30DAY_FOLLOWUP';

export interface EmailLogEntry {
  id: string;
  stage: EmailStage;
  subject: string;
  body: string;
  sentAt?: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'SCHEDULED';
  scheduledFor?: string;
  mailjetMessageId?: string;
}

export interface Invoice {
  id: string;
  clientId: string;
  amount: number;
  retainerAmount?: number;
  retainerStatus?: 'PENDING' | 'PAID' | 'WAIVED';
  retainerPaidAt?: string;
  approvalFeeAmount?: number;
  lineItem: string;
  status: 'PENDING' | 'PAID' | 'OVERDUE';
  issuedAt: string;
  dueAt: string;
  paidAt?: string;
  overdueAlertSent: boolean;
}

export interface NegativeItem {
  id: string;
  type: 'LATE_PAYMENT' | 'COLLECTION' | 'CHARGE_OFF' | 'INQUIRY' | 'BANKRUPTCY' | 'JUDGMENT';
  bureau: string;
  creditor: string;
  accountNumber?: string;
  balance?: number;
  dateOpened?: string;
  dateOfFirstDelinquency?: string;
  impactScore: 1 | 2 | 3 | 4 | 5; // 5 = highest negative impact
  disputeStrategy: 'FORMAL_FCRA' | 'GOODWILL' | 'DEBT_VALIDATION' | 'WAIT_SEVEN_YEARS';
  notes?: string;
}

export interface DebtAccount {
  id: string;
  creditor: string;
  accountNumber?: string;
  balance: number;
  interestRate: number;
  minimumPayment: number;
  creditLimit?: number;
  highBalance?: number;
  dateOpened?: string;
  status?: string;
  paymentStatus?: string;
  bureau?: string;
  type: 'CREDIT_CARD' | 'PERSONAL_LOAN' | 'AUTO' | 'STUDENT' | 'MEDICAL' | 'MORTGAGE' | 'OTHER';
}

export interface CreditReportPersonalInfo {
  fullName?: string;
  nameVariants?: string[];
  identityMismatchWarning?: string;
  dateOfBirth?: string;
  yearOfBirth?: string;
  ssnLast4?: string;
  currentAddress?: string;
  previousAddresses?: string[];
  employers?: string[];
  phone?: string;
}

export interface CreditReportSummaryMetrics {
  openAccountsCount?: number;
  closedAccountsCount?: number;
  positiveAccountsCount?: number;
  delinquentAccountsCount?: number;
  publicRecordsCount?: number;
  totalBalances?: number;
  totalCreditLimits?: number;
  monthlyPaymentsTotal?: number;
  lastParsedAt?: string;
  sourceFileName?: string;
  monitoringProvider?: string;
}

export type CreditBureauTag = 'Equifax' | 'Experian' | 'TransUnion';

export interface CreditProfile {
  currentScores: {
    equifax?: number;
    experian?: number;
    transunion?: number;
  };
  targetScore: number;
  reportText: string;
  negativeItems: NegativeItem[];
  debtAccounts: DebtAccount[];
  bureauSources?: Partial<Record<'equifax' | 'experian' | 'transunion', { fileName: string; uploadedAt: string; docId?: string; parsedScore?: number }>>;
  currentUtilization?: number;
  totalAvailableCredit?: number;
  totalDebt?: number;
  oldestAccountAge?: number; // months
  numberOfInquiries?: number;
  personalInfoOnReport?: CreditReportPersonalInfo;
  reportSummary?: CreditReportSummaryMetrics;
}

export interface ShellEntityRecord {
  id: string;
  legalName: string;
  dba?: string;
  entityType: 'LLC' | 'C-Corp' | 'S-Corp' | 'Sole Proprietor' | 'Partnership';
  formationState: string;
  ein: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  createdAt: string;
  updatedAt: string;
}

export type StaffRole = 'admin' | 'operator' | 'readonly_auditor';

export interface AuthUserRecord {
  id: string;
  shellId: string;
  workspaceId?: string;
  email: string;
  name: string;
  role: StaffRole;
  passwordHash: string;
  mfaEnabled?: boolean;
  mfaSecretEnc?: string;
  disabled?: boolean;
  lastLoginAt?: string;
  seeded?: boolean;
  createdAt: string;
}

export type DispatchTransportMode = 'LIVE' | 'SIMULATION';

export interface DispatchEventRecord {
  id: string;
  correlationId: string;
  channel: 'EMAIL' | 'CERTIFIED_MAIL';
  eventType: 'DISPATCH_QUEUED' | 'DISPATCH_SENT' | 'DISPATCH_SIMULATED' | 'DISPATCH_FAILED';
  stageOrLetterType: string;
  clientId: string;
  recipient?: string;
  provider: 'MAILJET' | 'LETTERSTREAM';
  transportMode: DispatchTransportMode;
  status: 'QUEUED' | 'SENT' | 'SIMULATED' | 'FAILED';
  externalId?: string;
  trackingNumber?: string;
  error?: string;
  timestamp: string;
}

export interface SeedRunRecord {
  id: string;
  seedKey: string;
  mode: 'DETERMINISTIC' | 'CI_AUDIT';
  startedAt: string;
  completedAt: string;
  status: 'SUCCESS' | 'FAILED';
  counts: {
    shells: number;
    users: number;
    clients: number;
    disputes: number;
    einsValidated: number;
  };
  integrityPassed: boolean;
  errors: string[];
}

export interface DataIntegrityIssue {
  severity: 'ERROR' | 'WARN';
  entity: string;
  entityId: string;
  field: string;
  message: string;
}

export interface DataIntegrityReport {
  passed: boolean;
  checkedAt: string;
  counts: {
    shells: number;
    users: number;
    clients: number;
    seedRuns: number;
    dispatchEvents: number;
  };
  issues: DataIntegrityIssue[];
}

export type UploadedDocumentCategory =
  | 'CREDIT_REPORT'
  | 'IRS_EIN_LETTER'
  | 'BUSINESS_FORMATION'
  | 'GOVERNMENT_ID'
  | 'UTILITY_OR_ADDRESS'
  | 'BANK_STATEMENT'
  | 'OTHER';

export type AutoFillArea = 'identity' | 'business' | 'creditProfile' | 'serviceConnections';

export interface ClientDocumentRecord {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  category: UploadedDocumentCategory;
  bureauHint?: CreditBureauTag;
  parsedScore?: number;
  uploadedAt: string;
  extractionMethod: 'DETERMINISTIC' | 'DETERMINISTIC+AI' | 'AI_VISION';
  detectedFieldsCount: number;
  appliedAreas: AutoFillArea[];
  summary: string;
  extractedTextPreview: string;
}

export interface DetectedFieldEntry {
  area: AutoFillArea;
  field: string;
  label: string;
  value: string;
}

export interface DocumentAutoFillPayload {
  identity: {
    firstName?: string;
    lastName?: string;
    dateOfBirth?: string;
    ssnLast4?: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    state?: string;
    zip?: string;
  };
  business: {
    companyName?: string;
    ein?: string;
    businessType?: string;
    formationState?: string;
    formationYear?: number;
    entityType?: BusinessProfile['entityType'];
    einLetterStatus?: BusinessProfile['einLetterStatus'];
    currentNaicsCode?: string;
    websiteUrl?: string;
    businessEmail?: string;
    businessPhone?: string;
    businessBankName?: string;
    hasDedicatedBusinessBank?: boolean;
    averageMonthlyRevenue?: number;
    monthsInBusiness?: number;
    actualOperationsDescription?: string;
    dunsNumber?: string;
  };
  creditProfile: {
    scores?: { equifax?: number; experian?: number; transunion?: number };
    negativeItems?: NegativeItem[];
    debtAccounts?: DebtAccount[];
    inquiries?: NegativeItem[];
    totalAvailableCredit?: number;
    totalDebt?: number;
    currentUtilization?: number;
    oldestAccountAge?: number;
    numberOfInquiries?: number;
    personalInfoOnReport?: CreditReportPersonalInfo;
    reportSummary?: CreditReportSummaryMetrics;
    reportText?: string;
    bureauSources?: Partial<Record<'equifax' | 'experian' | 'transunion', { fileName: string; uploadedAt: string; docId?: string; parsedScore?: number }>>;
  };
  serviceConnections: {
    monitoringProvider?: string;
  };
  detectedFields: DetectedFieldEntry[];
  category: UploadedDocumentCategory;
  extractionMethod: 'DETERMINISTIC' | 'DETERMINISTIC+AI' | 'AI_VISION';
  warnings: string[];
  parseNotes: string[];
  extractedText: string;
}

export interface ClientServiceConnections {
  // Each service is signed up for and connected by the client themselves, OR client chooses Agency Full-Service paid via Stripe Checkout.
  dispatchMode?: 'CLIENT_SELF' | 'AGENCY_PAID' | 'PRINT_YOURSELF';
  monitoring?: { provider?: string; apiKey?: string; apiSecret?: string; syncUrl?: string; lastSyncAt?: string };
  mailjet?: { apiKey?: string; secretKey?: string; fromEmail?: string; fromName?: string; mode?: 'CLIENT_SELF' | 'AGENCY_MANAGED' };
  letterstream?: {
    apiKey?: string;
    apiSecret?: string;
    mode?: 'CLIENT_SELF' | 'AGENCY_PAID' | 'PRINT_YOURSELF';
    stripeCheckoutSessionId?: string;
    stripePaymentStatus?: 'UNPAID' | 'PENDING' | 'PAID';
    paidCredits?: number;
    lastPaidAt?: string;
  };
}

export interface Client {
  id: string;
  shellId?: string;
  ownerUserId?: string;
  // Contact Info
  firstName: string;
  lastName: string;
  dateOfBirth?: string;
  ssnLast4?: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  // Business Info
  companyName: string;
  hasCompany?: boolean;
  ein?: string;
  serviceConnections?: ClientServiceConnections;
  businessType?: string;
  businessProfile?: BusinessProfile;
  truebuildProfile?: TrueBuildProfile;
  positiveReportingSuite?: PositiveReportingSuite;
  fundingReadiness?: FundingReadinessProfile;
  // Contract
  plan: PricingPlan;
  stage: PipelineStage;
  signedAt?: string;
  approvedAt?: string;
  intakeToken: string; // unique URL token for public intake form
  // Credit Data
  creditProfile: CreditProfile;
  fcraSession?: FcraWalkthroughSession;
  // Operations
  agentOutputs: Partial<Record<AgentId, AgentResult>>;
  emailLog: EmailLogEntry[];
  disputes: DisputeLetter[];
  invoice?: Invoice;
  documents?: ClientDocumentRecord[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
// FCRA LEGAL STRATEGY & TRI-BUREAU WALKTHROUGH TYPES
// ============================================================

export interface CrossBureauFieldComparison {
  fieldName: string;
  equifaxValue?: string;
  experianValue?: string;
  transunionValue?: string;
  isDiscrepancy: boolean;
  legalViolationNote?: string;
}

export interface CrossBureauAccountAudit {
  id: string;
  creditor: string;
  accountNumberMasked: string;
  accountType: string;
  fields: CrossBureauFieldComparison[];
  hasDiscrepancy: boolean;
  accuracyViolationCited: boolean; // 15 U.S.C. § 1681e(b)
  disputeGrounds: string[];
}

export interface FcraEvidenceFile {
  id: string;
  title: string;
  type:
    | 'INITIAL_REPORT'
    | 'SIGNED_DISPUTE'
    | 'CERTIFIED_MAIL_RECEIPT'
    | 'USPS_DELIVERY_CONFIRMATION'
    | 'BUREAU_RESPONSE'
    | 'CFPB_CONFIRMATION';
  bureau?: 'Equifax' | 'Experian' | 'TransUnion';
  trackingNumber?: string;
  dateSentOrDelivered?: string;
  fileNotes?: string;
  verified: boolean;
  createdAt: string;
}

export interface BureauInvestigationDeadline {
  bureau: 'Equifax' | 'Experian' | 'TransUnion';
  trackingNumber?: string;
  deliveredDate?: string;
  day30Deadline?: string;
  investigationWindowDays?: 30 | 45;
  trackingArchiveDueDate?: string;
  responseReceivedDate?: string;
  followUpWindowDays?: number;
  followUpTargetDate?: string;
  angleType?: DisputeType;
  channel?: DisputeChannel;
  reinsertionDetected?: boolean;
  reinsertionNoticeMissing?: boolean;
  status:
    | 'PENDING_DELIVERY'
    | 'UNDER_INVESTIGATION'
    | '30_DAYS_EXPIRED'
    | 'DELETED'
    | 'VERIFIED_WITHOUT_METHOD'
    | 'PARTIALLY_MODIFIED'
    | 'REINSERTED'
    | 'UPDATED';
  outcomeNotes?: string;
}

export type DisputeRoundOutcome =
  | 'PENDING'
  | 'DELETED'
  | 'VERIFIED_UNCHANGED'
  | 'PARTIALLY_MODIFIED'
  | 'REINSERTED'
  | 'NO_RESPONSE';

export interface DisputeRoundRecord {
  id: string;
  roundNumber: number;
  bureau: 'Equifax' | 'Experian' | 'TransUnion';
  angleType: DisputeType;
  channel: DisputeChannel;
  trackingNumber?: string;
  deliveredDate?: string;
  investigationWindowDays: 30 | 45;
  investigationDueDate?: string;
  trackingArchiveDueDate?: string;
  responseReceivedDate?: string;
  followUpWindowDays?: number;
  followUpTargetDate?: string;
  outcome: DisputeRoundOutcome;
  nextAction?: string;
  humanReviewed: boolean;
  createdAt: string;
}

export interface BaselineItemSnapshot {
  itemKey: string;
  bureau: string;
  creditor: string;
  itemType: NegativeItem['type'];
  accountNumberMasked?: string;
  balance?: number;
  dateOpened?: string;
  dateOfFirstDelinquency?: string;
  capturedAt: string;
}

export interface DeletedItemSnapshot {
  id: string;
  itemKey: string;
  bureau: string;
  creditor: string;
  itemType: NegativeItem['type'];
  accountNumberMasked?: string;
  deletedOn: string;
  roundNumber: number;
  noticeReceived?: boolean;
}

export interface FcraWalkthroughSession {
  currentStep: 1 | 2 | 3 | 4 | 5;
  discrepanciesAudited: CrossBureauAccountAudit[];
  evidenceFiles: FcraEvidenceFile[];
  investigationDeadlines: BureauInvestigationDeadline[];
  checkedTacticSteps?: Record<string, boolean>;
  disputeRounds?: DisputeRoundRecord[];
  baselineSnapshot?: BaselineItemSnapshot[];
  deletedHistory?: DeletedItemSnapshot[];
  cfpbComplaintDraft?: string;
  intentToSueDraft?: string;
  completedSteps: number[];
  updatedAt: string;
}

export interface TrueBuildVendor {
  id: number;
  name: string;
  tier: 1 | 2 | 3 | 4;
  category: string;
  terms: string;
  minInvoice: number;
  reportsTo: string;
  pgRequired: boolean;
  applicationUrl: string;
  underwritingTips: string;
  applied?: boolean;
  locked?: boolean;
}

export interface TrueBuildTradeline {
  id: string;
  vendorId: number;
  vendorName: string;
  tier: number;
  creditLimit: number;
  accountNumber: string;
  openedDate: string;
  status: 'APPROVED' | 'PENDING';
  reportsTo: string;
}

export interface TrueBuildPaymentRecord {
  id: string;
  tradelineId: string;
  vendorName: string;
  invoiceNumber: string;
  invoiceAmount: number;
  invoiceDate: string;
  paidDate: string;
  daysRelativeToDue: number;
  status: 'PAID';
}

export interface TrueBuildMetrics {
  paydexScore: number | null;
  experianIntelliscore: number | null;
  equifaxCommercial: number | null;
  unlockedTier: 1 | 2 | 3 | 4;
  totalCreditLimit: number;
  tier1Count: number;
  tier2Count: number;
  tier3Count: number;
  tier4Count: number;
}

export interface TrueBuildProfile {
  dunsNumber?: string;
  metrics: TrueBuildMetrics;
  tradelines: TrueBuildTradeline[];
  paymentRecords: TrueBuildPaymentRecord[];
}

export const TRUEBUILD_DEFAULT_VENDORS: TrueBuildVendor[] = [
  { id: 1, name: 'Uline', tier: 1, category: 'Shipping Supplies', terms: 'Net 30', minInvoice: 50.0, reportsTo: 'Experian, D&B', pgRequired: false, applicationUrl: 'https://www.uline.com/CustomerService/CreditApplication', underwritingTips: "Check 'Invoice My Account' at checkout." },
  { id: 2, name: 'Grainger', tier: 1, category: 'Industrial/MRO', terms: 'Net 30', minInvoice: 50.0, reportsTo: 'D&B', pgRequired: false, applicationUrl: 'https://www.grainger.com/content/credit-services', underwritingTips: 'Requires active state LLC registration.' },
  { id: 3, name: 'Quill', tier: 1, category: 'Office Supplies', terms: 'Net 30', minInvoice: 100.0, reportsTo: 'D&B', pgRequired: false, applicationUrl: 'https://www.quill.com/account/net30terms', underwritingTips: 'Place 1-2 small pre-paid orders first.' },
  { id: 4, name: 'Nav Prime', tier: 1, category: 'Financial Monitoring', terms: 'Net 30', minInvoice: 49.99, reportsTo: 'D&B, Experian, Equifax', pgRequired: false, applicationUrl: 'https://www.nav.com', underwritingTips: 'Reports monthly to all three corporate credit bureaus.' },
  { id: 5, name: 'The CEO Creative', tier: 1, category: 'Office Supplies', terms: 'Net 30', minInvoice: 60.0, reportsTo: 'Equifax, CreditSafe', pgRequired: false, applicationUrl: 'https://theceocreative.com/net-30-application/', underwritingTips: 'Requires min $60 initial catalog purchase.' },
  { id: 6, name: 'Home Depot Pro Commercial', tier: 2, category: 'Hardware & Building', terms: 'Revolving / Net 30', minInvoice: 100.0, reportsTo: 'Experian, D&B', pgRequired: false, applicationUrl: 'https://www.homedepot.com/c/Credit_Center', underwritingTips: 'Apply under Commercial Revolving account.' },
  { id: 7, name: 'WEX Fleet Fuel Card', tier: 2, category: 'Fuel Services', terms: 'Net 15 / Net 30', minInvoice: 75.0, reportsTo: 'Experian, D&B', pgRequired: false, applicationUrl: 'https://www.wexinc.com/solutions/fleet-cards/', underwritingTips: 'Fleet card; strictly reports early payment velocity.' },
  { id: 8, name: 'Staples Business Advantage', tier: 2, category: 'Commercial Supplies', terms: 'Revolving', minInvoice: 100.0, reportsTo: 'D&B', pgRequired: false, applicationUrl: 'https://www.staples.com/credit', underwritingTips: 'Requires 3+ reporting tradelines on D&B.' },
  { id: 9, name: 'Amazon Business American Express', tier: 3, category: 'General Purchasing', terms: 'Net 60 / Revolving', minInvoice: 250.0, reportsTo: 'Experian, D&B', pgRequired: false, applicationUrl: 'https://www.amazon.com/businesscredit', underwritingTips: "Select 'Company Liability Only' option." },
  { id: 10, name: "Sam's Club Business Mastercard", tier: 3, category: 'Club Store / Equipment', terms: 'Revolving', minInvoice: 250.0, reportsTo: 'D&B, Experian, Equifax', pgRequired: false, applicationUrl: 'https://www.samsclub.com/credit', underwritingTips: 'Synchrony Bank commercial underwriting rules.' },
  { id: 11, name: 'Chase Ink Business Preferred', tier: 4, category: 'Commercial Bank Card', terms: 'Revolving', minInvoice: 500.0, reportsTo: 'Equifax, Experian', pgRequired: true, applicationUrl: 'https://creditcards.chase.com/business', underwritingTips: 'Requires personal guarantor credit score 680+.' },
  { id: 12, name: 'Bank of America Business Advantage', tier: 4, category: 'Credit Line / Card', terms: 'Revolving', minInvoice: 1000.0, reportsTo: 'Experian, Equifax', pgRequired: true, applicationUrl: 'https://www.bankofamerica.com/smallbusiness/credit-cards/', underwritingTips: 'Established commercial bank deposits accelerate limit increases.' },
];

// ============================================================
// POSITIVE TRADELINE & RENT/UTILITY REPORTING TYPES (RYEZING 10X)
// ============================================================

export type PositiveTradelineType =
  | 'RENT'
  | 'ELECTRIC'
  | 'GAS'
  | 'WATER'
  | 'INTERNET'
  | 'MOBILE'
  | 'STREAMING'
  | 'CREDIT_BUILDER';

export interface PositiveTradeline {
  id: string;
  type: PositiveTradelineType;
  providerName: string;
  accountNumberMasked: string;
  monthlyAmount: number;
  startDate: string;
  backdatedMonths: number; // 0 to 24 months retroactive verification
  reportingBureaus: ('Equifax' | 'Experian' | 'TransUnion')[];
  status: 'CONNECTED' | 'VERIFIED' | 'REPORTING' | 'PENDING';
  lastReportedDate?: string;
  onTimePaymentCount: number;
  notes?: string;
  createdAt: string;
}

export interface RentReportingProfile {
  landlordName: string;
  propertyAddress: string;
  monthlyRent: number;
  leaseStartDate: string;
  leaseEndDate?: string;
  verificationMethod: 'BANK_PLAID' | 'PROPERTY_PORTAL' | 'LEASE_LEDGER' | 'CASH_RECEIPTS';
  backdatingRequested: boolean;
  backdatedMonths: number;
  status: 'CONNECTED' | 'VERIFIED' | 'REPORTING';
  verifiedAt?: string;
}

export interface MonthlyScoreProjectionPoint {
  month: number;
  label: string;
  baselineScore: number;
  projectedScore: number;
  scoreGain: number;
  milestoneReached?: string;
  keyDrivers: string[];
}

export interface CreditFactorScoreItem {
  name: string;
  weight: number;
  score: number;
  rating: 'POOR' | 'FAIR' | 'GOOD' | 'EXCELLENT';
  detail: string;
  actionRecommendation: string;
}

export interface CreditFactorDiagnostic {
  paymentHistory: CreditFactorScoreItem;
  creditUtilization: CreditFactorScoreItem;
  accountAge: CreditFactorScoreItem;
  creditMix: CreditFactorScoreItem;
  newCredit: CreditFactorScoreItem;
  overallScoreEstimate: number;
}

export interface CreditBuilderProductRecommendation {
  id: string;
  name: string;
  provider: string;
  type: 'SECURED_CARD' | 'INSTALLMENT_BUILDER' | 'REVOLVING_LINE';
  minDepositOrFee: string;
  reportsTo: string;
  noHardPull: boolean;
  approvalOdds: 'GUARANTEED' | 'EXCELLENT' | 'VERY_HIGH';
  targetScoreTier: string;
  applicationUrl: string;
  highlightBenefit: string;
}

export const DEFAULT_CREDIT_BUILDER_PRODUCTS: CreditBuilderProductRecommendation[] = [
  {
    id: 'prod-self',
    name: 'Self Credit Builder Account',
    provider: 'Self Financial (Lead Bank / Sunrise Banks)',
    type: 'INSTALLMENT_BUILDER',
    minDepositOrFee: '$25/month installment',
    reportsTo: 'Equifax, Experian, TransUnion',
    noHardPull: true,
    approvalOdds: 'GUARANTEED',
    targetScoreTier: 'Any Score (Under 580 Welcome)',
    applicationUrl: 'https://www.self.inc',
    highlightBenefit: 'Builds forced savings while reporting 12-24 months of on-time installment payments without hard inquiry.'
  },
  {
    id: 'prod-kikoff',
    name: 'Kikoff Credit Line ($750)',
    provider: 'Kikoff Inc.',
    type: 'REVOLVING_LINE',
    minDepositOrFee: '$5/month service fee',
    reportsTo: 'Equifax, Experian, TransUnion',
    noHardPull: true,
    approvalOdds: 'GUARANTEED',
    targetScoreTier: 'No Credit / Rebuilding (< 620)',
    applicationUrl: 'https://kikoff.com',
    highlightBenefit: 'Instant $750 revolving credit line at 0% APR. Lowers overall utilization ratio instantly.'
  },
  {
    id: 'prod-opensky',
    name: 'OpenSky® Secured Visa®',
    provider: 'Capital Bank, N.A.',
    type: 'SECURED_CARD',
    minDepositOrFee: '$200 refundable deposit',
    reportsTo: 'Equifax, Experian, TransUnion',
    noHardPull: true,
    approvalOdds: 'GUARANTEED',
    targetScoreTier: 'No Credit Check Required (300 - 600)',
    applicationUrl: 'https://www.openskycc.com',
    highlightBenefit: 'Zero credit check required. Reports to all 3 credit bureaus monthly as a primary revolving tradeline.'
  },
  {
    id: 'prod-discover-secured',
    name: 'Discover it® Secured Credit Card',
    provider: 'Discover Bank',
    type: 'SECURED_CARD',
    minDepositOrFee: '$200 refundable deposit',
    reportsTo: 'Equifax, Experian, TransUnion',
    noHardPull: false,
    approvalOdds: 'EXCELLENT',
    targetScoreTier: 'Rebuilding (560 - 660)',
    applicationUrl: 'https://www.discover.com/credit-cards/secured/',
    highlightBenefit: '2% cash back at gas stations & restaurants. Automatic monthly review starting at month 7 to transition to unsecured.'
  },
  {
    id: 'prod-credit-strong',
    name: 'Credit Strong MAGNUM ($10,000)',
    provider: 'Austin Capital Bank',
    type: 'INSTALLMENT_BUILDER',
    minDepositOrFee: '$55/month',
    reportsTo: 'Equifax, Experian, TransUnion',
    noHardPull: true,
    approvalOdds: 'VERY_HIGH',
    targetScoreTier: 'Commercial & Personal Scaling (600+)',
    applicationUrl: 'https://www.creditstrong.com',
    highlightBenefit: 'Large $10,000 installment tradeline. Perfect for positioning for high-limit commercial funding.'
  },
  {
    id: 'prod-ava',
    name: 'Ava Credit Builder & Card',
    provider: 'Ava Financial',
    type: 'REVOLVING_LINE',
    minDepositOrFee: '$0 annual fee ($6/mo builder)',
    reportsTo: 'Equifax, Experian, TransUnion',
    noHardPull: true,
    approvalOdds: 'GUARANTEED',
    targetScoreTier: 'Thin File / Rebuilding (< 650)',
    applicationUrl: 'https://meetava.com',
    highlightBenefit: 'Revolving card dedicated exclusively for subscriptions (Netflix, Spotify) ensuring 0% missed payment risk.'
  }
];

export interface PositiveReportingSuite {
  tradelines: PositiveTradeline[];
  rentProfile?: RentReportingProfile;
  projection: MonthlyScoreProjectionPoint[];
  factorDiagnostic?: CreditFactorDiagnostic;
  recommendedProducts: CreditBuilderProductRecommendation[];
  totalMonthlyReportingAmount: number;
  totalSeasonedMonthsAdded: number;
  projected6MonthGain: number;
  updatedAt: string;
}

// ============================================================
// FUNDING READINESS & BANK STACKING TYPES
// ============================================================

export type InstitutionType = 'credit_union' | 'national_bank' | 'regional_bank' | 'cdfi';
export type BureauSlug = 'equifax' | 'experian' | 'transunion';
export type BankingCheckSystem = 'chexsystems' | 'early_warning' | 'sbfe' | 'other';

export interface BankRelationship {
  id: string;
  institutionName: string;
  institutionType: InstitutionType;
  openedDate: string;
  initialDeposit: number;
  statementCloseoutBalance: number;
  productsHeld: string[];
  hasOverdraftOrNegative: boolean;
  internalHistoryNotes?: string;
  personalPullBureaus: BureauSlug[];
  bankingCheckSystem?: BankingCheckSystem | null;
  pullBehaviorNotes?: string;
  createdAt: string;
}

export interface TrackedCreditAccount {
  id: string;
  accountName: string;
  accountType: 'revolving' | 'installment' | 'au_tradeline';
  isBusinessAccount: boolean;
  isAuthorizedUser: boolean;
  openedDate: string;
  balance: number;
  creditLimit: number;
  status: 'open' | 'closed';
}

export interface EntityReadinessSettings {
  inquiries90d: number;
  naicsCode: string;
  neutralManagementName: boolean;
  commercialOrAgentAddress: boolean;
  domainEmail: boolean;
  dedicatedBusinessChecking: boolean;
  updatedAt?: string;
}

export interface FundingReadinessProfile {
  bankRelationships: BankRelationship[];
  trackedAccounts: TrackedCreditAccount[];
  entitySettings: EntityReadinessSettings;
}

export interface ProviderSettings {
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  companyName: string;
  // EIN, monitoring, Mailjet, and LetterStream are per-client connections
  // (see Client.serviceConnections), never global agency settings.
}

export interface MonitoringSyncStatus {
  provider: string | null;
  mode: 'API_LIVE' | 'REPORT_PARSER' | 'UNCONFIGURED';
  credentialsConfigured: boolean;
  // Per-client connection counts. Clients sign up for and connect
  // monitoring, Mailjet, and LetterStream themselves; none of these
  // is a global production blocker.
  clientsWithEin: number;
  clientsWithMonitoring: number;
  clientsWithMailjet: number;
  clientsWithLetterstream: number;
  placeholderDetected: boolean;
  placeholders: string[];
  clientsTracked: number;
  clientsWithReports: number;
  lastSyncAt: string | null;
  syncReady: boolean;
  productionReady: boolean;
  blockers: string[];
  seedSummary: {
    totalRuns: number;
    lastRunAt: string | null;
    lastStatus: SeedRunRecord['status'] | null;
    lastIntegrityPassed: boolean | null;
  };
  dispatchSummary: {
    totalEvents: number;
    liveSent: number;
    simulated: number;
    failed: number;
    lastEventAt: string | null;
  };
  integrity: DataIntegrityReport;
  message: string;
}

export interface DataStore {
  shell?: ShellEntityRecord;
  workspaces?: WorkspaceRecord[];
  users?: AuthUserRecord[];
  clients: Client[];
  settings: ProviderSettings;
  seedRuns?: SeedRunRecord[];
  dispatchEvents?: DispatchEventRecord[];
  webhookDeliveries?: WebhookDeliveryRecord[];
  auditLogs?: AuditLogEntry[];
  seedEinRegistry?: string[];
  version: string;
}

// API Response types
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

export const PIPELINE_STAGES: Record<PipelineStage, { label: string; color: string; description: string }> = {
  NEW: { label: 'New Client', color: 'blue', description: 'Agreement signed, awaiting docs' },
  DOCS_VERIFIED: { label: 'Docs Verified', color: 'indigo', description: 'Identity & business docs confirmed' },
  SUBMITTED: { label: 'Submitted', color: 'purple', description: 'Applications submitted to lenders' },
  APPROVED: { label: 'Approved ✓', color: 'emerald', description: 'Credit facility approved' },
  INVOICE_SENT: { label: 'Invoice Sent', color: 'yellow', description: 'Success fee invoice delivered' },
  PAID: { label: 'Paid ✓', color: 'green', description: 'Success fee received' },
  DISPUTE_ACTIVE: { label: 'Dispute Active', color: 'orange', description: 'FCRA dispute letters sent' },
  POST_CARE: { label: 'Post-Care', color: 'teal', description: '90-day maintenance & growth phase' },
  CLOSED: { label: 'Closed', color: 'gray', description: 'File closed' },
};

export const AGENT_META: Record<AgentId, { title: string; icon: string; description: string }> = {
  COMPREHENSIVE_AUDIT: { title: 'Forensic Credit Audit', icon: '🔍', description: 'Identify every negative item ranked by score impact' },
  ROADMAP_90_DAY: { title: '90-Day Repair Roadmap', icon: '🗺️', description: 'Step-by-step dispute & recovery timeline' },
  DEBT_OPTIMIZER: { title: 'Debt Strategy Optimizer', icon: '📉', description: 'Snowball vs. Avalanche + AZEO utilization plan' },
  DISPUTE_LETTER: { title: 'FCRA Dispute Letter Factory', icon: '⚖️', description: 'FCRA §611/623 compliant bureau dispute letters' },
  GOODWILL_LETTER: { title: 'Goodwill Adjustment Specialist', icon: '🤝', description: 'Creditor goodwill deletion request letters' },
  INQUIRY_MINIMIZER: { title: 'Hard Inquiry Minimizer', icon: '🛡️', description: 'Inquiry damage control & timing strategy' },
  SECONDARY_FREEZE: { title: 'Secondary Bureau Freeze Engine', icon: '🔒', description: 'LexisNexis, SageStream & Innovis freeze guide' },
  CREDIT_GROWTH: { title: 'Credit Growth Architect', icon: '📈', description: '1% utilization strategy & credit-builder roadmap' },
  // ── 5-Prompt Business Underwriting & Funding Readiness Engine ──
  BIZ_FORMATION_EIN: { title: 'LLC Formation & EIN Audit', icon: '🏛️', description: 'Prompt 1: Articles, EIN CP575, ownership & SOS registry consistency' },
  BIZ_ADDRESS_FOOTPRINT: { title: 'Address & Digital Footprint', icon: '📍', description: 'Prompt 2: Address type industry fit, Google profile & 411 registry' },
  BIZ_NAICS_CLASSIFICATION: { title: 'Operational NAICS Code', icon: '🏷️', description: 'Prompt 3: Actual operations classification vs underwriter risk trap' },
  BIZ_COMMINGLING_FINANCES: { title: 'Commingling & Corporate Veil', icon: '💳', description: 'Prompt 4: Forensic personal vs business funds & IRS/veil protection' },
  BIZ_FUNDING_READINESS: { title: 'Funding Readiness Evaluation', icon: '🎯', description: 'Prompt 5: Synthesis score, Ready/Attention/Fix badges & action plan' },
  // ── FCRA Tri-Bureau Discrepancy & Statutory Action Engine ──
  FCRA_STATUTORY_AUDIT: { title: 'FCRA Statutory Audit & Tri-Bureau Discrepancy', icon: '⚖️', description: 'Cross-bureau comparison across 15 fields, 15 U.S.C. § 1681i/e(b)/n/o & 5-step playbook' },
};

export const EMAIL_STAGE_META: Record<EmailStage, { subject: string; trigger: string; icon: string }> = {
  WELCOME: { subject: 'Welcome to Your Credit Acceleration Program', trigger: 'On agreement signing', icon: '👋' },
  DOCS_VERIFIED: { subject: 'Status Update: Underwriting Package Approved', trigger: 'On docs verified', icon: '✅' },
  SUBMITTED: { subject: 'Applications Submitted – Real-Time Underwriting in Progress', trigger: 'On submission', icon: '📤' },
  APPROVED: { subject: '🎉 CONGRATULATIONS! Your First Business Credit Facility is Approved!', trigger: 'On approval', icon: '🎉' },
  PAYMENT_CONFIRMED: { subject: 'Payment Confirmed: Card Activation & 1% Utilization Guide', trigger: 'On payment received', icon: '💳' },
  OVERDUE_48H: { subject: 'URGENT NOTICE: Outstanding Success Fee – Action Required', trigger: '48hrs after approval if unpaid', icon: '⚠️' },
  POST_CARE_45DAY: { subject: '45-Day Check-In: Scaling Your Lines to $50,000+', trigger: '45 days after payment', icon: '🚀' },
  LETTERS_READY: { subject: 'Action Required', trigger: 'On gen', icon: 'x' },
  DISPUTE_30DAY_FOLLOWUP: { subject: '30 days', trigger: '30 days', icon: 'x' },
};

// ============================================================================
// TRUEBUILD 2.0 PLATFORM EXTENSIONS (P0-P6)
// ============================================================================

export type DisputeLifecycleStage =
  | 'REPORT_RECEIVED'
  | 'INACCURACIES_IDENTIFIED'
  | 'EVIDENCE_COLLECTED'
  | 'DISPUTE_DRAFTED'
  | 'ADMIN_APPROVED'
  | 'CORRESPONDENCE_DISPATCHED'
  | 'RESPONSE_RECEIVED'
  | 'OUTCOME_VERIFIED'
  | 'NEXT_ACTION_SCHEDULED';

export type DisputeApprovalStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface DisputeLifecycleEvent {
  id: string;
  stage: DisputeLifecycleStage;
  label: string;
  actorEmail: string;
  timestamp: string;
  note?: string;
}

export type DocumentCategoryType =
  | 'CREDIT_REPORT'
  | 'IRS_EIN_LETTER'
  | 'GOVERNMENT_ID'
  | 'BUSINESS_FORMATION'
  | 'BANK_STATEMENT'
  | 'UTILITY_OR_ADDRESS'
  | 'BUREAU_RESPONSE'
  | 'AGREEMENT'
  | 'GENERAL';

export type DocumentReviewStatus = 'NEEDS_REVIEW' | 'VERIFIED' | 'CONFLICT';

export interface EncryptedPayload {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  data: string;
  sha256: string;
}

export interface DocumentFieldConfidence {
  field: string;
  label: string;
  value: string;
  confidence: number; // 0-100
  tier: 'HIGH' | 'MEDIUM' | 'LOW';
  sourceFileName: string;
}

export interface DocumentConflict {
  field: string;
  label: string;
  existingValue: string;
  incomingValue: string;
  existingSource: string;
  incomingSource: string;
  severity: 'HIGH' | 'MEDIUM';
  resolved?: boolean;
}

export interface FieldSourceAttribution {
  documentId?: string;
  fileName: string;
  category?: string;
  confidence: number;
  extractedAt: string;
}

export interface MissingDocumentChecklistItem {
  key: DocumentCategoryType;
  label: string;
  required: boolean;
  present: boolean;
  status: 'VERIFIED' | 'NEEDS_REVIEW' | 'MISSING';
  documentIds: string[];
  fileNames: string[];
}

export interface ScoreHistoryPoint {
  date: string;
  equifax: number | null;
  experian: number | null;
  transunion: number | null;
  source?: string;
}

export interface ClientPortalMessage {
  id: string;
  senderRole: 'CLIENT' | 'ADVISOR' | 'SYSTEM';
  senderName: string;
  body: string;
  createdAt: string;
  readByAdvisor?: boolean;
  readByClient?: boolean;
}

export interface ClientAppointment {
  id: string;
  title: string;
  scheduledAt: string;
  durationMinutes: number;
  status: 'REQUESTED' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
  meetingType: 'ONBOARDING' | 'DISPUTE_REVIEW' | 'FUNDING_STRATEGY' | 'PORTAL_CHECKIN';
  notes?: string;
  createdAt: string;
}

export interface CopilotRecommendation {
  id: string;
  actionType: 'STAGE_DISPUTES' | 'REQUEST_DOCUMENT' | 'PREPARE_APPROVAL' | 'LOG_FOLLOWUP' | 'FUNDING_STEP';
  title: string;
  description: string;
  requiresHumanApproval: true;
  payload?: Record<string, unknown>;
}

export interface CopilotAnswer {
  question: string;
  answer: string;
  model: string;
  generatedAt: string;
  redactedForExternalLlm: boolean;
  citations: Array<{ type: 'DOCUMENT' | 'DISPUTE' | 'DISCREPANCY' | 'DEADLINE' | 'SCORE'; label: string; refId?: string }>;
  recommendations: CopilotRecommendation[];
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  slug: string;
  brandTitle?: string;
  primaryColor?: string;
  retentionDays: number;
  requireAdminApprovalForDispatch: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  workspaceId: string;
  actorEmail: string;
  actorRole: StaffRole | 'client_portal' | 'system';
  action: string;
  resourceType: 'AUTH' | 'CLIENT' | 'DOCUMENT' | 'DISPUTE' | 'DISPATCH' | 'WORKSPACE' | 'BACKUP' | 'PORTAL' | 'COPILOT' | 'ORCHESTRATOR' | 'WORKFLOW' | 'REPORT';
  resourceId: string;
  summary: string;
  redactedDetails?: Record<string, unknown>;
  ip?: string;
  timestamp: string;
}

export interface CommandCenterMetrics {
  workspaceId: string;
  activeClients: number;
  disputesAwaitingApproval: number;
  responsesOverdue: number;
  documentsAwaitingReview: number;
  scoreChangesPositive: number;
  avgScoreDelta: number;
  connectedServicesCount: number;
  connectedClientsCount: number;
  outstandingInvoicesCount: number;
  outstandingInvoicesAmount: number;
  filterClientIds: {
    activeClients: string[];
    disputesAwaitingApproval: string[];
    responsesOverdue: string[];
    documentsAwaitingReview: string[];
    scoreChanges: string[];
    connectedServices: string[];
    outstandingInvoices: string[];
  };
}

// TypeScript declaration merging cleanly extends core entities for TrueBuild 2.0
export interface ShellEntityRecord {
  workspaceId?: string;
}

export interface DisputeLetter {
  approvalStatus?: DisputeApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
  respondedAt?: string;
  lifecycleStage?: DisputeLifecycleStage;
  lifecycleHistory?: DisputeLifecycleEvent[];
  evidenceDocumentIds?: string[];
  outcomeStatus?: 'DELETED' | 'VERIFIED_ACCURATE' | 'UPDATED' | 'NO_RESPONSE' | 'PENDING';
  nextActionAt?: string;
}

export interface ClientDocumentRecord {
  sha256Hash?: string;
  isDuplicate?: boolean;
  duplicateOfFileName?: string;
  duplicateOfDocumentId?: string;
  reviewStatus?: DocumentReviewStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  archived?: boolean;
  retainUntil?: string;
  redactedTextPreview?: string;
  encryptedContent?: EncryptedPayload;
  fieldConfidences?: Record<string, DocumentFieldConfidence>;
  conflicts?: DocumentConflict[];
}

export interface CreditProfile {
  scoreHistory?: ScoreHistoryPoint[];
}

export interface ProviderSettings {
  retentionDays?: number;
  requireMfaForAdmins?: boolean;
}

export interface Client {
  workspaceId?: string;
  seeded?: boolean;
  portalPasswordHash?: string;
  selfRegistered?: boolean;
  portalLastLoginAt?: string;
  hasCompany?: boolean;
  archived?: boolean;
  archivedAt?: string;
  bureauWaiver?: {
    waived: boolean;
    missingBureaus: CreditBureauTag[];
    reason: string;
    waivedBy?: string;
    waivedAt?: string;
  };
  fieldSources?: Record<string, FieldSourceAttribution>;
  portalMessages?: ClientPortalMessage[];
  appointments?: ClientAppointment[];
  copilotHistory?: CopilotAnswer[];
  workflowTasks?: WorkflowTask[];
  orchestrationRuns?: OrchestrationRunRecord[];
  v3CaseId?: string;
  v3Revision?: number;
  v3Resolution?: V3ResolutionSnapshot;
}

export interface WebhookDeliveryRecord {
  eventId: string;
  event: string;
  caseId?: string;
  jobId?: string;
  revision?: number;
  stage?: string;
  receivedAt: string;
}

export interface V3ResolutionOpportunity {
  rowId: string;
  agency: string;
  furnisher: string;
  type: string;
  flags: string[];
  checks: Array<{ route: string; detail: string; priority: string }>;
}

export interface V3ResolutionSnapshot {
  ranAt: string;
  mode: 'UNRESTRICTED_3.0';
  rowsEvaluated: number;
  draftsGenerated: number;
  creditItemsCount: number;
  bankingItemsCount: number;
  secondaryFreezeTargets: string[];
  opportunities: V3ResolutionOpportunity[];
  pythonSynced?: boolean;
  summary: string;
}

// ============================================================================
// TRUEBUILD AI MULTI-AGENT ORCHESTRATOR, WORKFLOWS, COMMS & REPORTS (v2.5)
// ============================================================================

export type OrchestratorAgentRole =
  | 'INTAKE'
  | 'DOCUMENT'
  | 'CREDIT_ANALYST'
  | 'DISPUTE'
  | 'COMPLIANCE'
  | 'MONITORING'
  | 'CLIENT_RELATIONS'
  | 'OVERSEER';

export interface OrchestratorFinding {
  agentRole: OrchestratorAgentRole;
  agentTitle: string;
  status: 'PASS' | 'ACTION_NEEDED' | 'WARNING' | 'BLOCKED';
  summary: string;
  evidence: string[];
  confidence: number;
}

export type WorkflowTaskType =
  | 'APPROVE_DISPUTES'
  | 'STAGE_DISPUTES'
  | 'REQUEST_MISSING_DOC'
  | 'RESOLVE_DOC_CONFLICT'
  | 'ESCALATE_OVERDUE_BUREAU'
  | 'SEND_PROGRESS_UPDATE'
  | 'INVOICE_REMINDER';

export interface WorkflowTask {
  id: string;
  clientId: string;
  workspaceId: string;
  clientName: string;
  type: WorkflowTaskType;
  agentRole: OrchestratorAgentRole;
  title: string;
  description: string;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  status: 'PENDING_APPROVAL' | 'APPROVED_EXECUTED' | 'DISMISSED';
  requiresHumanApproval: true;
  draftPreview?: string;
  payload?: Record<string, unknown>;
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

export interface OrchestrationRunRecord {
  id: string;
  clientId: string;
  workspaceId: string;
  triggeredBy: string;
  triggeredAt: string;
  readinessScore: number;
  compliancePassed: boolean;
  overseerSummary: string;
  findings: OrchestratorFinding[];
  generatedTaskIds: string[];
}

export interface CommunicationLogItem {
  id: string;
  clientId: string;
  workspaceId: string;
  clientName: string;
  channel: 'EMAIL' | 'CERTIFIED_MAIL' | 'PORTAL_MESSAGE' | 'AI_DRAFT';
  direction: 'OUTBOUND' | 'INBOUND' | 'DRAFT';
  subject: string;
  preview: string;
  status: string;
  timestamp: string;
  actor?: string;
  trackingNumber?: string;
}

export interface ClientProgressReport {
  reportId: string;
  generatedAt: string;
  agency: {
    workspaceId: string;
    workspaceName: string;
    brandTitle: string;
    primaryColor: string;
  };
  client: {
    id: string;
    fullName: string;
    companyName: string;
    einMasked: string;
    plan: PricingPlan;
    stage: PipelineStage;
    stageLabel: string;
  };
  scores: {
    equifax: number | null;
    experian: number | null;
    transunion: number | null;
    targetScore: number;
    deltaAverage: number;
    history: ScoreHistoryPoint[];
  };
  disputes: {
    totalDraftedOrSent: number;
    awaitingApproval: number;
    dispatched: number;
    responsesReceived: number;
    verifiedDeletions: number;
    overdueCount: number;
    items: Array<{
      id: string;
      bureau: string;
      roundNumber: number;
      lifecycleStage: DisputeLifecycleStage;
      approvalStatus: DisputeApprovalStatus;
      trackingNumber?: string;
      outcomeStatus?: string;
    }>;
  };
  discrepanciesCount: number;
  documentsCollected: number;
  nextMilestones: string[];
  personalSummary?: {
    utilizationPct: number;
    totalAvailableCredit: number;
    totalDebt: number;
    oldestAccountAgeMonths: number;
    inquiriesCount: number;
    debtAccountsCount: number;
    negativeItemsCount: number;
  };
  croaComplianceNotice: string;
}

export interface WorkspaceRecord {
  saasTier?: 'STARTER' | 'GROWTH' | 'ENTERPRISE_OS';
  clientQuota?: number;
  seatQuota?: number;
  billingStatus?: 'ACTIVE' | 'TRIAL' | 'SUSPENDED';
}
