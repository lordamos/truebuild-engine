import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseReport, syncParsedCreditIntoClient } from '../server/core/reportParser.js';
import { isGarbageCreditorName } from '../server/core/letterIdentity.js';
import type { Client } from '../shared/types/credit.js';

// Sanitized fixtures reproducing the two PDF text layouts that produced
// "WORST" / header-fragment creditors in production. No real consumer data.

const CREDIT_KARMA_EQ = `
612
Calculated using VantageScore 3.0
Provided by Equifax
View report from
Jan 01, 2026
JANE Q SAMPLE
Personal Information
NAMES REPORTED
JANE Q SAMPLE
Accounts
AUTO LOANS
ACME AUTO FINANCE
Reported: Nov. 15, 2025
Overview
You have 100% left to pay on this loan.
$9,000.00
Closed
TodayCreditCardsLoansBanking
1/1/26, 7:23 PMYour Credit Health | Credit Karma
https://www.creditkarma.com/credit-health/equifax/credit-report/print1/10
Balance
$9000
Highest Balance
$8500
Monthly paymentNo Info
OpenedAug. 14, 2024 (1 yr, 4 mos)
Payment History
You've made 29% of payments for this account on time.
 JFMAMJJASOND
2025
CurrentLateUnknownDerogatory
Last paymentJul. 01, 2025
Current Payment StatusIn Repossession
Worst Payment StatusIn Repossession
Account Details
Account statusClosed
TypeAuto
RemarksInvoluntary repossession
Creditor Information
ACME AUTO FINANCE
PO BOX 1
Example, MI 48086
CREDIT CARDS
EXAMPLE PREMIER
Reported: Dec. 06, 2025
Overview
You're currently using 145% of your account's limit.
Balance
$1014
Credit limit
$700
OpenedOct. 31, 2020 (5 yrs, 1 mo)
Payment History
You've made 13% of payments for this account on time.
CurrentLateUnknownDerogatory
Last paymentMay 01, 2022
Current Payment StatusCharge-off
Amount past due$1014
Worst Payment StatusCharge-off
Account Details
Account statusClosed
TypeCredit Card
RemarksCharged off account
Creditor Information
EXAMPLE PREMIER
1 Main St
Example, SD 57107
GOOD BANK CARD
Reported: Nov. 02, 2025
Overview
You're currently using 10% of your account's limit.
Balance
$50
Credit limit
$500
OpenedMar. 01, 2024 (1 yr, 9 mos)
Current Payment StatusCurrent
Worst Payment StatusCurrent
Account Details
Account statusOpen
TypeCredit Card
Creditor Information
GOOD BANK CARD
2 Main St
Example, CA 94111
Hard Inquiries
EXAMPLE LENDER INC
Inquiry: Aug. 12, 2025
See an error?
Collections
EXAMPLE CAPITAL LL
Reported: Oct. 24, 2025
Overview
You have 100% left to pay on this collection.
Balance
$1964
Highest Balance
$1964
OpenedOct. 23, 2023 (2 yrs, 1 mo)
Account statusOpen
TypeNo Info
RemarksCollection account
Original Creditor NameNo Info
Creditor Information
EXAMPLE CAPITAL LL
200 14th Ave E
Example, MN 56377
EXAMPLE CAPITAL LL
Reported: Oct. 24, 2025
Overview
You have 100% left to pay on this collection.
Balance
$479
Highest Balance
$479
OpenedJul. 21, 2024 (1 yr, 5 mos)
Account statusOpen
RemarksCollection account
Creditor Information
EXAMPLE CAPITAL LL
200 14th Ave E
Example, MN 56377
`;

const EXPERIAN_NATIVE = `
Prepared For
JANE SAMPLE
Date GeneratedJan 01, 2026
Report Number0000-0000-00
At a Glance6 Accounts0 Public Records2 Hard Inquiries
Accounts
GOOD BANK CARD
Account Info
Account NameGOOD BANK CARD
Account Number123456XXXX
Account TypeCredit card
ResponsibilityIndividual
Interest TypeFixed
Date Opened03/01/2024
StatusOpen/Never late.
Status UpdatedDec 2025
Balance$50
Credit Limit$500
Highest Balance$100
On Record UntilJan 2036
Payment History
Payment history guide
Contact Info
AddressPO BOX 1,
EXAMPLE CA 90051
ACME AUTO CORPORATION
Potentially Negative
Account Info
Account NameACME AUTO
CORPORATION
Account Number12132XXXX
Account TypeAuto Loan
ResponsibilityIndividual
Interest TypeFixed
Date Opened08/14/2024
StatusRepossession. $9,000 past due
as of Dec 2025.
Status UpdatedMar 2025
Balance$9,000
Original Balance$8,500
Terms57 Months
On Record UntilAug 2031
Payment History
Payment history guide
Repossession as of Dec 2025
Balance Histories
DateBalanceScheduled PaymentPaid
Nov 2025$9,000$0$0
Contact Info
AddressPO BOX 5070,
EXAMPLE MI 48086
EXAMPLE CONTROL, LLC
Potentially Negative
Account Info
Account NameEXAMPLE CONTROL, LLC
Account Number686375XX
Account TypeCollection
ResponsibilityIndividual
Date Opened07/05/2025
StatusCollection account. $1,090 past
due as of Dec 2025.
Balance$1,090
Original Balance$1,090
On Record UntilApr 2030
Payment History
Collection as of Dec 2025
Original CreditorEXAMPLE TELECOM
Contact Info
Address3300 EXAMPLE TRL,
EXAMPLE MO 63045
EXAMPLE CONTROL, LLC
Potentially Negative
Account Info
Account NameEXAMPLE CONTROL, LLC
Account Number686375XX
Account TypeCollection
ResponsibilityIndividual
Date Opened07/05/2025
StatusCollection account. $53 past due
as of Dec 2025.
Balance$53
Original Balance$53
On Record UntilMay 2030
Payment History
Collection as of Dec 2025
Original CreditorEXAMPLE TELECOM
Contact Info
Address3300 EXAMPLE TRL,
EXAMPLE MO 63045
EXAMPLE CAPITAL SYSTEMS
Potentially Negative
Account Info
Account NameEXAMPLE CAPITAL SYSTEMS
Account Number371323XXXX
Account TypeDebt Buyer
ResponsibilityIndividual
Date Opened06/20/2022
StatusCollection account. $1,042 past
due as of Dec 2025.
Balance$1,042
Original Balance$1,042
On Record UntilJul 2026
Payment History
Collection as of Dec 2025
Balance Histories
DateBalanceScheduled PaymentPaid
Nov 2025$1,042$0$0
Contact Info
AddressPO BOX 105082,
EXAMPLE MN 56377
EXAMPLE PREMIER BANKCARD
Potentially Negative
Account Info
Account NameEXAMPLE PREMIER BANKCARD
Account Number517800XXXX
Account TypeCredit card
ResponsibilityIndividual
Date Opened10/31/2020
StatusAccount charged off. $1,014 written
off.
Balance$1,014
Credit Limit$700
Highest Balance$1,014
On Record UntilOct 2027
Payment History
Charge-off as of Dec 2025
Contact Info
AddressPO BOX 9,
EXAMPLE SD 57107
`;

function blankClient(): Client {
  return {
    id: 'cli-parser-test', firstName: 'Jane', lastName: 'Sample', email: '', phone: '',
    address: '', city: '', state: '', zip: '', companyName: '', plan: 'A', stage: 'NEW',
    intakeToken: 'tok', creditProfile: {
      currentScores: {}, targetScore: 750, reportText: '',
      negativeItems: [
        { id: 'old1', type: 'CHARGE_OFF', bureau: 'Equifax', creditor: 'Worst', balance: 0, impactScore: 5, disputeStrategy: 'FORMAL_FCRA' },
        { id: 'old2', type: 'COLLECTION', bureau: 'Experian', creditor: 'due as of Dec 2026.', balance: 1090, impactScore: 5, disputeStrategy: 'DEBT_VALIDATION' },
        { id: 'keep', type: 'COLLECTION', bureau: 'TransUnion', creditor: 'KEEPER LLC', balance: 10, impactScore: 5, disputeStrategy: 'DEBT_VALIDATION' },
      ],
      debtAccounts: [
        { id: 'oldd', creditor: 'NAMES REPORTED', balance: 11839, interestRate: 0, minimumPayment: 0, type: 'AUTO', bureau: 'Equifax' },
      ],
    },
    agentOutputs: {}, emailLog: [], disputes: [], notes: '',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  } as Client;
}

describe('reportParserFormats', () => {
  it('parses Credit Karma Equifax layout with real creditors, no WORST', () => {
    const r = parseReport(CREDIT_KARMA_EQ, { bureauHint: 'Equifax' });
    assert.equal(r.scores.equifax, 612);
    const names = r.negativeItems.map((n) => n.creditor);
    assert.ok(names.includes('ACME AUTO FINANCE'), names.join(','));
    assert.ok(names.includes('EXAMPLE PREMIER'));
    // Same collector at two balances both retained.
    assert.equal(r.negativeItems.filter((n) => n.creditor === 'EXAMPLE CAPITAL LL').length, 2);
    assert.ok(!names.some((n) => /worst|names reported|todaycredit/i.test(n)), names.join(','));
    assert.ok(r.debtAccounts.some((d) => d.creditor === 'GOOD BANK CARD' && d.creditLimit === 500));
    assert.ok(r.inquiries.some((q) => q.creditor === 'EXAMPLE LENDER INC'));
    assert.ok(r.currentUtilization <= 100, `util ${r.currentUtilization}`);
  });

  it('parses Experian native layout, fragments never become creditors', () => {
    const r = parseReport(EXPERIAN_NATIVE, { bureauHint: 'Experian' });
    const names = r.negativeItems.map((n) => n.creditor);
    assert.ok(names.includes('ACME AUTO CORPORATION'), names.join(','));
    assert.ok(names.includes('EXAMPLE PREMIER BANKCARD'));
    assert.equal(r.negativeItems.filter((n) => n.creditor === 'EXAMPLE CONTROL, LLC').length, 2);
    assert.ok(names.includes('EXAMPLE CAPITAL SYSTEMS'));
    assert.ok(!names.some((n) => /due as of|datebalance|addresspo|on behalf|^off/i.test(n)), names.join(','));
    // Collections/debt-buyer accounts are not double-counted as debt accounts.
    assert.ok(!r.debtAccounts.some((d) => d.creditor === 'EXAMPLE CAPITAL SYSTEMS'));
    assert.ok(r.debtAccounts.some((d) => d.creditor === 'GOOD BANK CARD'));
    const acme = r.negativeItems.find((n) => n.creditor === 'ACME AUTO CORPORATION');
    assert.equal(acme?.accountNumber, '****2132');
    assert.equal(acme?.dateOpened, '2024-08-14');
  });

  it('garbage filter rejects production fragment shapes', () => {
    for (const bad of ['Worst', 'Worst Payment Status', 'NAMES REPORTED', 'due as of Dec 2026.',
      'DATEBALANCE PAST DUE AS OF DEC 2026.', 'OFF.', 'DEC 2026.', 'ADDRESSPO BOX 105082',
      'ON BEHALF OF', 'TodayCreditCardsLoansBanking', 'DateBalanceScheduled PaymentPaid']) {
      assert.equal(isGarbageCreditorName(bad), true, bad);
    }
    for (const good of ['CREDIT COLLECTIONS', 'EXAMPLE CAPITAL LL', 'FIRST PREMIER', 'LVNV FUNDING LLC']) {
      assert.equal(isGarbageCreditorName(good), false, good);
    }
  });

  it('re-parse sync replaces that bureau instead of accumulating stale items', () => {
    const client = blankClient();
    const eq = parseReport(CREDIT_KARMA_EQ, { bureauHint: 'Equifax' });
    syncParsedCreditIntoClient(client, {
      negativeItems: eq.negativeItems, debtAccounts: eq.debtAccounts, inquiries: eq.inquiries,
    }, { bureauHint: 'Equifax' });
    const names = client.creditProfile.negativeItems.map((n) => n.creditor);
    assert.ok(!names.includes('Worst'), names.join(','));
    assert.ok(names.includes('KEEPER LLC'), 'other bureau retained');
    assert.ok(!client.creditProfile.debtAccounts.some((d) => d.creditor === 'NAMES REPORTED'));
    const countAfterFirst = client.creditProfile.negativeItems.length;
    // Re-running the same re-parse must not grow the dossier.
    const eq2 = parseReport(CREDIT_KARMA_EQ, { bureauHint: 'Equifax' });
    syncParsedCreditIntoClient(client, {
      negativeItems: eq2.negativeItems, debtAccounts: eq2.debtAccounts, inquiries: eq2.inquiries,
    }, { bureauHint: 'Equifax' });
    assert.equal(client.creditProfile.negativeItems.length, countAfterFirst);
  });
});
