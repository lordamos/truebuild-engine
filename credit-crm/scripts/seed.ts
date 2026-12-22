import crypto from 'crypto';
import path from 'path';
import { pathToFileURL } from 'url';
import type {
  AuthUserRecord,
  Client,
  DataIntegrityReport,
  DispatchEventRecord,
  SeedRunRecord,
  ShellEntityRecord,
} from '../shared/types/credit.js';
import { generateDeterministicEin, validateEin } from '../shared/einGenerator.js';
import { evaluateClientFundability } from '../shared/fundingReadiness.js';
import { generateClientCustomDisputeLetters } from '../server/core/letterCustomizer.js';
import { initializeFcraSession } from '../server/core/fcraEngine.js';
import {
  getRawStore,
  recordSeedRun,
  replaceStore,
  saveAuthUser,
  saveClient,
  saveSettings,
  saveShellRecord,
} from '../server/core/dataStore.js';
import { hashPasswordScrypt } from '../server/core/auth.js';
import {
  dispatchCertifiedMailThroughPipeline,
  dispatchEmailThroughPipeline,
} from '../server/core/dispatchPipeline.js';
import { runDataIntegrityAudit } from '../server/core/monitoring.js';

export interface DeterministicSeedOptions {
  seedKey?: string;
  mode?: 'DETERMINISTIC' | 'CI_AUDIT';
  simulateDispatch?: boolean;
  adminPassword?: string;
  fixedTimestamp?: string;
}

export interface DeterministicSeedResult {
  shell: ShellEntityRecord;
  authUser: AuthUserRecord;
  clients: Client[];
  seedRun: SeedRunRecord;
  dispatchEvents: DispatchEventRecord[];
  integrity: DataIntegrityReport;
}

function deterministicUuid(seed: string): string {
  const hex = crypto.createHash('sha256').update(seed).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function seedDeterministicWorkspace(
  options: DeterministicSeedOptions = {}
): Promise<DeterministicSeedResult> {
  const startedAt = options.fixedTimestamp || new Date().toISOString();
  const seedKey = (options.seedKey || process.env.SEED_KEY || 'truebuild-deterministic-v1').trim();
  const mode = options.mode || 'DETERMINISTIC';
  const adminPassword =
    options.adminPassword ||
    process.env.CRM_ADMIN_PASSWORD ||
    `SeedPass-${crypto.createHash('sha256').update(seedKey).digest('hex').slice(0, 12)}`;

  // 1. Shell Entity Record. EIN is per-client, entered by the client;
  // no agency EIN is embedded or seeded.
  const shellEin = '';

  const shell: ShellEntityRecord = {
    id: 'shell-sumthin3lse-global',
    legalName: 'Sumthin3lse Global Solutions LLC',
    dba: 'Sumthin3lse Global',
    entityType: 'LLC',
    formationState: 'FL',
    ein: shellEin,
    email: 'admin@sumthin3lse.com',
    phone: '(321) 555-0199',
    address: '2055 Warrior Ave SE',
    city: 'Palm Bay',
    state: 'FL',
    zip: '32909',
    createdAt: startedAt,
    updatedAt: startedAt,
  };
  saveShellRecord(shell);

  // 2. Auth User Record linked to Shell
  const deterministicSalt = crypto
    .createHash('sha256')
    .update(`${seedKey}:auth-salt`)
    .digest('hex')
    .slice(0, 32);

  const authUser: AuthUserRecord = {
    id: 'user-seed-admin',
    shellId: shell.id,
    email: process.env.CRM_ADMIN_EMAIL || 'admin@sumthin3lse.com',
    name: 'Darwin Hayle',
    role: 'admin',
    passwordHash: hashPasswordScrypt(adminPassword, deterministicSalt),
    seeded: true,
    createdAt: startedAt,
  };
  saveAuthUser(authUser);

  // Sync non-secret agency shell settings
  const currentStore = getRawStore();
  saveSettings({
    ...currentStore.settings,
    name: authUser.name,
    email: shell.email,
    phone: shell.phone,
    address: shell.address,
    city: shell.city,
    state: shell.state,
    zip: shell.zip,
    companyName: shell.legalName,
  });

  // 3. Deterministic Client Records linked to Shell + Auth + Validated EINs
  const clientSpecs = [
    {
      id: 'client-seed-vance',
      firstName: 'Marcus',
      lastName: 'Vance',
      email: 'marcus.vance@vanceadvisory.com',
      phone: '(321) 555-0184',
      address: '1420 Palm Bay Rd NE, Suite 210',
      city: 'Palm Bay',
      state: 'FL',
      zip: '32905',
      companyName: 'Vance Advisory Group LLC',
      ein: generateDeterministicEin(`${seedKey}:client:vance`),
      plan: 'A' as const,
      stage: 'DISPUTE_ACTIVE' as const,
      scores: { equifax: 642, experian: 638, transunion: 651 },
      negativeItems: [
        {
          id: deterministicUuid(`${seedKey}:neg:midland-eq`),
          type: 'COLLECTION' as const,
          bureau: 'Equifax',
          creditor: 'Midland Credit Management',
          accountNumber: 'XXXX-8821',
          balance: 1450,
          dateOpened: '2023-03-14',
          dateOfFirstDelinquency: '2022-08-01',
          impactScore: 5 as const,
          disputeStrategy: 'FORMAL_FCRA' as const,
        },
        {
          id: deterministicUuid(`${seedKey}:neg:midland-ex`),
          type: 'COLLECTION' as const,
          bureau: 'Experian',
          creditor: 'Midland Credit Management',
          accountNumber: 'XXXX-8821',
          balance: 1620,
          dateOpened: '2023-04-02',
          dateOfFirstDelinquency: '2022-09-01',
          impactScore: 5 as const,
          disputeStrategy: 'FORMAL_FCRA' as const,
        },
      ],
    },
    {
      id: 'client-seed-apex',
      firstName: 'Elena',
      lastName: 'Morales',
      email: 'elena.morales@apexcoastallogistics.com',
      phone: '(321) 555-0142',
      address: '880 Malabar Rd SE, Suite 104',
      city: 'Palm Bay',
      state: 'FL',
      zip: '32907',
      companyName: 'Apex Coastal Logistics LLC',
      ein: generateDeterministicEin(`${seedKey}:client:apex`),
      plan: 'B' as const,
      stage: 'DOCS_VERIFIED' as const,
      scores: { equifax: 678, experian: 684, transunion: 672 },
      negativeItems: [],
    },
  ];

  const seededClients: Client[] = [];
  let totalDisputes = 0;

  for (const spec of clientSpecs) {
    const isPlanA = spec.plan === 'A';
    const retainerAmount = isPlanA ? 250 : 0;
    const approvalFeeAmount = isPlanA ? 1000 : 1500;
    const invoiceAmount = retainerAmount + approvalFeeAmount;
    const client: Client = {
      id: spec.id,
      shellId: shell.id,
      ownerUserId: authUser.id,
      firstName: spec.firstName,
      lastName: spec.lastName,
      email: spec.email,
      phone: spec.phone,
      address: spec.address,
      city: spec.city,
      state: spec.state,
      zip: spec.zip,
      companyName: spec.companyName,
      ein: spec.ein,
      seeded: true,
      serviceConnections: { monitoring: { provider: 'IdentityIQ' } },
      businessType: 'LLC',
      plan: spec.plan,
      stage: spec.stage,
      signedAt: startedAt,
      intakeToken: deterministicUuid(`${seedKey}:intake:${spec.id}`),
      creditProfile: {
        currentScores: spec.scores,
        targetScore: 760,
        reportText: `Tri-Merge Seeded Disclosure for ${spec.companyName} (${spec.ein})`,
        negativeItems: spec.negativeItems,
        debtAccounts: [],
      },
      agentOutputs: {},
      emailLog: [],
      disputes: [],
      invoice: {
        id: deterministicUuid(`${seedKey}:invoice:${spec.id}`),
        clientId: spec.id,
        amount: invoiceAmount,
        retainerAmount,
        retainerStatus: isPlanA ? 'PENDING' : 'WAIVED',
        approvalFeeAmount,
        lineItem: isPlanA
          ? 'Tier A — $250 Initial Retainer + $1,000 Upon Approval'
          : 'Tier B — $0 Upfront + $1,500 Deferred Performance Fee',
        status: 'PENDING',
        issuedAt: startedAt,
        dueAt: startedAt,
        overdueAlertSent: false,
      },
      notes: `Deterministically seeded (${seedKey})`,
      createdAt: startedAt,
      updatedAt: startedAt,
    };

    client.fcraSession = initializeFcraSession(client);
    if (spec.negativeItems.length > 0) {
      const letters = generateClientCustomDisputeLetters(client, client.creditProfile, {
        tone: 'FORENSIC_AUDITOR',
      });
      client.disputes = letters;
      totalDisputes += letters.length;
    }

    evaluateClientFundability(client);
    saveClient(client);
    seededClients.push(client);
  }

  // Persist generated seed EINs into registry so production/live client checks reject them across restarts
  const storeAfterSeed = getRawStore();
  const registry = new Set<string>(storeAfterSeed.seedEinRegistry || []);
  for (const sc of seededClients) {
    if (sc.ein) registry.add(sc.ein);
  }
  storeAfterSeed.seedEinRegistry = Array.from(registry);
  replaceStore(storeAfterSeed);

  // 4. Optional simulated dispatch through the unified event-driven pipeline
  const emittedDispatchEvents: DispatchEventRecord[] = [];
  if (options.simulateDispatch) {
    const primaryClient = seededClients[0];
    const emailOut = await dispatchEmailThroughPipeline({
      clientId: primaryClient.id,
      stage: 'WELCOME',
      simulate: true,
      correlationId: `seed-email-${seedKey}`,
      email: {
        toEmail: primaryClient.email,
        toName: `${primaryClient.firstName} ${primaryClient.lastName}`,
        subject: `Welcome to ${shell.legalName}`,
        htmlBody: `<p>Onboarding confirmed for ${primaryClient.companyName}.</p>`,
      },
    });
    emittedDispatchEvents.push(...emailOut.events);

    if (primaryClient.disputes.length > 0) {
      const firstLetter = primaryClient.disputes[0];
      const mailOut = await dispatchCertifiedMailThroughPipeline({
        client: primaryClient,
        letter: firstLetter,
        bureau: firstLetter.bureau || 'Experian',
        simulate: true,
        correlationId: `seed-mail-${seedKey}`,
      });
      emittedDispatchEvents.push(...mailOut.events);
    }
  }

  // 5. Post-seed EIN + Relationship Integrity Verification
  const errors: string[] = [];
  const einsToCheck = seededClients.map((c) => c.ein || ''); // shell/agency EIN is never embedded; EIN is per-client
  let einsValidated = 0;
  for (const ein of einsToCheck) {
    const res = validateEin(ein);
    if (!res.valid) {
      errors.push(`Invalid seeded EIN ${ein}: ${res.reason}`);
    } else {
      einsValidated++;
    }
  }

  const integrity = runDataIntegrityAudit();
  if (!integrity.passed) {
    for (const issue of integrity.issues) {
      errors.push(`${issue.entity}:${issue.entityId}.${issue.field}: ${issue.message}`);
    }
  }

  const completedAt = options.fixedTimestamp || new Date().toISOString();
  const seedRun: SeedRunRecord = {
    id: deterministicUuid(`${seedKey}:run:${completedAt}`),
    seedKey,
    mode,
    startedAt,
    completedAt,
    status: errors.length === 0 ? 'SUCCESS' : 'FAILED',
    counts: {
      shells: 1,
      users: 1,
      clients: seededClients.length,
      disputes: totalDisputes,
      einsValidated,
    },
    integrityPassed: errors.length === 0 && integrity.passed,
    errors,
  };
  recordSeedRun(seedRun);

  // Ensure seeded store remains clean (replaceStore not needed unless cleaning stale state)
  void replaceStore;

  return {
    shell,
    authUser,
    clients: seededClients,
    seedRun,
    dispatchEvents: emittedDispatchEvents,
    integrity: runDataIntegrityAudit(),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const simulateDispatch = args.includes('--with-dispatch');
  const outIdx = args.indexOf('--out');
  if (outIdx >= 0 && args[outIdx + 1]) {
    process.env.CREDIT_CRM_DATA_FILE = path.resolve(args[outIdx + 1]);
  }
  const mode = args.includes('--ci') ? 'CI_AUDIT' : 'DETERMINISTIC';

  if (simulateDispatch && !process.env.ALLOW_SIMULATED_DISPATCH) {
    process.env.ALLOW_SIMULATED_DISPATCH = 'true';
  }

  const result = await seedDeterministicWorkspace({
    mode,
    simulateDispatch,
  });

  const summary = {
    seedRun: result.seedRun,
    shell: {
      id: result.shell.id,
      legalName: result.shell.legalName,
      ein: result.shell.ein,
    },
    authUser: {
      id: result.authUser.id,
      shellId: result.authUser.shellId,
      email: result.authUser.email,
      role: result.authUser.role,
    },
    clients: result.clients.map((c) => ({
      id: c.id,
      shellId: c.shellId,
      ownerUserId: c.ownerUserId,
      companyName: c.companyName,
      ein: c.ein,
      disputes: c.disputes.length,
      invoiceClientId: c.invoice?.clientId,
    })),
    dispatchEventsCount: result.dispatchEvents.length,
    integrity: result.integrity,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (!result.seedRun.integrityPassed) {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  });
}
