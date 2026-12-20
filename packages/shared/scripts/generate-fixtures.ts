/**
 * Generates the XLSX statement fixtures (run: node scripts/generate-fixtures.ts from packages/shared).
 * Output is committed; regenerate only when intentionally changing a fixture.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';

const out = (p: string) => fileURLToPath(new URL(`../../../fixtures/${p}`, import.meta.url));

function write(
  path: string,
  rows: unknown[][],
  dateFormat?: string,
  opts: { bookType?: 'xlsx' | 'biff8'; sheets?: string[] } = {},
) {
  const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true, dateNF: dateFormat });
  const wb = XLSX.utils.book_new();
  const [first = 'Statement', ...extra] = opts.sheets ?? [];
  XLSX.utils.book_append_sheet(wb, ws, first);
  for (const name of extra) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['']]), name);
  // Fixed metadata so the binary output is stable across runs.
  wb.Props = { Title: 'Fixture', CreatedDate: new Date(Date.UTC(2026, 10, 1)) };
  const bookType = opts.bookType ?? 'xlsx';
  writeFileSync(out(path), XLSX.write(wb, { type: 'buffer', bookType, compression: true }));
}

/** Running balances and totals for a made-up statement (amounts in rupees, 2 dp). */
function ledger(opening: number, txns: { dr?: number; cr?: number }[]) {
  let bal = opening;
  let dr = 0;
  let cr = 0;
  const balances = txns.map((t) => {
    dr += t.dr ?? 0;
    cr += t.cr ?? 0;
    bal = Math.round((bal - (t.dr ?? 0) + (t.cr ?? 0)) * 100) / 100;
    return bal;
  });
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    balances,
    debit: r2(dr),
    credit: r2(cr),
    closing: bal,
    drCount: txns.filter((t) => t.dr).length,
    crCount: txns.filter((t) => t.cr).length,
  };
}

// HDFC: text dates (dd/mm/yy), preamble, **** separator, wrapped narration, identical ₹20 rows, summary footer.
write('hdfc/savings.xlsx', [
  ['HDFC BANK Ltd.', '', '', '', '', '', ''],
  ['MR A SAMPLE', '', '', '', '', 'Account No :', '50100012345678'],
  ['12 SAMPLE NAGAR, PUNE', '', '', '', '', 'Statement From :', '01/10/2026 To : 31/10/2026'],
  ['', '', '', '', '', '', ''],
  [
    'Date',
    'Narration',
    'Chq./Ref.No.',
    'Value Dt',
    'Withdrawal Amt.',
    'Deposit Amt.',
    'Closing Balance',
  ],
  ['********', '********', '********', '********', '********', '********', '********'],
  [
    '01/10/26',
    'NEFT CR-HDFC0000123-ACME TECH PVT LTD-SALARY OCT 2026',
    'N274262626000001',
    '01/10/26',
    '',
    '95,000.00',
    '1,45,000.00',
  ],
  [
    '02/10/26',
    'UPI-SWIGGY LIMITED-SWIGGY.INSTAMART@YBL-YESB0YBLUPI-427512345678-',
    '0000427512345678',
    '02/10/26',
    '450.50',
    '',
    '1,44,549.50',
  ],
  ['', 'PAYMENT FROM PHONE', '', '', '', '', ''],
  [
    '02/10/26',
    'UPI-CHAI POINT-CHAIWALA@PAYTM-PYTM0123456-427512345600-UPI',
    '0000427512345600',
    '02/10/26',
    '20.00',
    '',
    '1,44,529.50',
  ],
  [
    '02/10/26',
    'UPI-CHAI POINT-CHAIWALA@PAYTM-PYTM0123456-427512345600-UPI',
    '0000427512345600',
    '02/10/26',
    '20.00',
    '',
    '1,44,509.50',
  ],
  [
    '05/10/26',
    'CC 000485498XXXXXX4321 AUTOPAY SI-TAD',
    '0000000000000000',
    '05/10/26',
    '18,500.00',
    '',
    '1,26,009.50',
  ],
  [
    '07/10/26',
    'POS 416021XXXXXX1234 DMART AVENUE SUPE',
    '0000627512345611',
    '07/10/26',
    '1,560.00',
    '',
    '1,24,449.50',
  ],
  [
    '15/10/26',
    'IMPS-427598761234-SELF-KKBK0000123-XXXXXX5678-TO KOTAK',
    '0000427598761234',
    '15/10/26',
    '20,000.00',
    '',
    '1,04,449.50',
  ],
  [
    '31/10/26',
    'INTEREST PAID TILL 31-OCT-2026',
    '0000000000000000',
    '31/10/26',
    '',
    '402.00',
    '1,04,851.50',
  ],
  ['', '', '', '', '', '', ''],
  ['STATEMENT SUMMARY :-', '', '', '', '', '', ''],
  ['Opening Balance', 'Dr Count', 'Cr Count', 'Debits', 'Credits', 'Closing Bal', ''],
  ['50,000.00', '6', '2', '40,550.50', '95,402.00', '1,04,851.50', ''],
]);

// ICICI: genuine Excel date cells and numeric amounts.
const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);
write(
  'icici/savings.xlsx',
  [
    ['DETAILED STATEMENT', '', '', '', '', '', '', ''],
    ['Account Number', '000401234567 ( INR ) - MR A SAMPLE', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', ''],
    [
      'S No.',
      'Value Date',
      'Transaction Date',
      'Cheque Number',
      'Transaction Remarks',
      'Withdrawal Amount (INR )',
      'Deposit Amount (INR )',
      'Balance (INR )',
    ],
    [
      1,
      d(2026, 10, 1),
      d(2026, 10, 1),
      '-',
      'NEFT-HDFCN52026100112345-ACME TECH PVT LTD-SALARY',
      0,
      95000,
      120000,
    ],
    [
      2,
      d(2026, 10, 3),
      d(2026, 10, 3),
      '-',
      'UPI/427512340001/ZEPTO/zepto.payu@hdfcbank/Payment',
      812.45,
      0,
      119187.55,
    ],
    [
      3,
      d(2026, 10, 4),
      d(2026, 10, 4),
      '-',
      'BIL/ONL/000123456789/MSEDCL/ELECTRICITY',
      1890,
      0,
      117297.55,
    ],
    [4, d(2026, 10, 6), d(2026, 10, 6), '000123', 'CLG/RENT OCT/LANDLORD NAME', 25000, 0, 92297.55],
    [
      5,
      d(2026, 10, 15),
      d(2026, 10, 15),
      '-',
      'ACH/GROWW-SIP/ICIC7012345678901',
      5000,
      0,
      87297.55,
    ],
  ],
  'dd/mm/yyyy',
);

// IDFC FIRST savings (.xlsx): long preamble with the summary block ABOVE the header, text dates
// (05-Oct-2026), numeric amounts, Total / count rows and an "End of the Statement" footer, plus a
// second sheet. Includes two genuinely identical ₹40 rows that must both be kept.
{
  const txns: { date: string; text: string; ref?: string; dr?: number; cr?: number }[] = [
    { date: '01-Oct-2026', text: 'UPI/CR/427512340001/ASHA SAMPLE/HDFC/ashasample/UPI', cr: 25000 },
    {
      date: '02-Oct-2026',
      text: 'UPI/DR/427512340002/CHAI POINT/YESB/chaipointmum/Payment',
      dr: 40,
    },
    {
      date: '02-Oct-2026',
      text: 'UPI/DR/427512340002/CHAI POINT/YESB/chaipointmum/Payment',
      dr: 40,
    },
    {
      date: '04-Oct-2026',
      text: 'NEFT/IDFBH26277000001/MEERA LANDLORD SHAH/ICIC0001234',
      dr: 18000,
    },
    {
      date: '06-Oct-2026',
      text: 'IMPS-OPM/627912340003/ASHA SAMPLE/HDFC0000123/9876/Sip top up',
      dr: 5000,
    },
    {
      date: '08-Oct-2026',
      text: 'IFT/10293847561/Ms. Rohini Waghmare/10012345678/RENT SHARE',
      cr: 9000,
    },
    {
      date: '10-Oct-2026',
      text: 'ATM-NFS/CASH WITHDRAWAL/SAMPLE TOWER STATION RD THANE MH IN/627912340004',
      dr: 2000,
    },
    { date: '12-Oct-2026', text: 'BB/CASH WITHDRAWAL BY SELF:000123/cash withdrwl by', dr: 1500 },
    {
      date: '14-Oct-2026',
      text: 'BB/CHQ DEP/000456/14-10-2026/PRAKASH DESHMUKH /',
      ref: '000456',
      cr: 3200,
    },
    { date: '31-Oct-2026', text: 'MONTHLY SAVINGS INTEREST CREDIT', cr: 61.25 },
  ];
  const L = ledger(48250.5, txns);
  write(
    'idfc/savings.xlsx',
    [
      ['STATEMENT OF ACCOUNT', '', '', '', '', '', ''],
      ['CUSTOMER ID', '1000000001', '', '', '', '', ''],
      ['ACCOUNT NUMBER', '10000000001', '', '', '', '', ''],
      ['STATEMENT PERIOD', '01-Oct-2026 TO 31-Oct-2026', '', '', '', '', ''],
      ['', '', '', '', '', '', ''],
      ['CUSTOMER NAME', 'Mr. A Sample', '', 'ACCOUNT BRANCH', 'PUNE - SAMPLE BRANCH', '', ''],
      ['IFSC', 'IDFB0040101', '', 'MICR', '411751001', '', ''],
      ['ACCOUNT TYPE', 'Savings Regular', '', 'CURRENCY', 'INR', '', ''],
      ['', '', '', '', '', '', ''],
      ['Opening Balance', 'Total Debit', 'Total Credit', 'Closing Balance', '', '', ''],
      [48250.5, L.debit, L.credit, L.closing, '', '', ''],
      ['', '', '', '', '', '', ''],
      ['Transaction Date', 'Value Date', 'Particulars', 'Cheque No.', 'Debit', 'Credit', 'Balance'],
      ...txns.map((t, i) => [
        t.date,
        t.date,
        t.text,
        t.ref ?? '',
        t.dr ?? '',
        t.cr ?? '',
        L.balances[i],
      ]),
      ['', '', '', '', '', '', ''],
      ['', '', 'Total', '', L.debit, L.credit, ''],
      ['', '', '', '', '', '', ''],
      ['Total number of Debits', L.drCount, '', '', '', '', ''],
      ['Total number of Credits', L.crCount, '', '', '', '', ''],
      ['', '', '', '', '', '', ''],
      ['End of the Statement', '', '', '', '', '', ''],
    ],
    undefined,
    { sheets: ['Account Statement', 'Important Message'] },
  );
}

// HDFC savings as a real legacy .xls (BIFF8): banner, address block, **** rules around the
// header, dd/mm/yy text dates, debit-card SI, dividends, salary, fund transfer, CRED card payment,
// and the STATEMENT SUMMARY footer with Dr/Cr counts.
{
  const txns: { date: string; text: string; ref: string; dr?: number; cr?: number }[] = [
    { date: '01/10/26', text: 'SAL FOR OCT 26', ref: '0000000000000000', cr: 85000 },
    {
      date: '02/10/26',
      text: 'ME DC SI 416021XXXXXX1234 SAMPLESTREAM* MONTHLY SUB',
      ref: '0000000000000000',
      dr: 649,
    },
    {
      date: '03/10/26',
      text: 'ACH C- SAMPLEMOTORSFINDIV26-000123',
      ref: '0000000000000123',
      cr: 312.5,
    },
    {
      date: '03/10/26',
      text: 'SAMPLE PHARMA LTD FINAL DIVIDEND 25 26',
      ref: '0000000000000000',
      cr: 88,
    },
    {
      date: '05/10/26',
      text: 'UPI-CRED CLUB-CRED.CLUB@AXISB-UTIB0000100-427512340005-PAYMENT ON CRED',
      ref: '0000427512340005',
      dr: 12450,
    },
    {
      date: '07/10/26',
      text: 'FT-A2AINT01 - 50100012345678 - - 10000000001 - SAMPLE WORKS PVT LTD',
      ref: '0000000000000000',
      cr: 1500,
    },
    {
      date: '09/10/26',
      text: 'NWD-416021XXXXXX1234-SAMPLE01-THANE',
      ref: '0000627912340006',
      dr: 3000,
    },
    {
      date: '11/10/26',
      text: 'DC INTL POS TXN DCC+ST 271026-EPR000000000001',
      ref: '0000000000000000',
      dr: 21.24,
    },
  ];
  const L = ledger(20000, txns);
  const stars = [
    '********',
    '*'.repeat(30),
    '************',
    '********',
    '*'.repeat(18),
    '*'.repeat(18),
    '*'.repeat(18),
  ];
  write(
    'hdfc/savings-legacy.xls',
    [
      ['HDFC BANK Ltd.', '', '', '', '', '', ''],
      ['', '', '', '', 'Account Branch :SAMPLE BRANCH', '', ''],
      ['MR A SAMPLE', '', '', '', 'Address :12 SAMPLE NAGAR', '', ''],
      ['PUNE 411001', '', '', '', 'City :PUNE 411001', '', ''],
      ['', '', '', '', 'Account No :50100012345678', '', ''],
      ['Statement From  :  01/10/2026         To  :  31/10/2026', '', '', '', '', '', ''],
      ['', '', '', '', 'RTGS/NEFT IFSC :HDFC0000001   MICR :411240001', '', ''],
      ['*'.repeat(50), '', '', '', '', '', ''],
      [
        'Date',
        'Narration',
        'Chq./Ref.No.',
        'Value Dt',
        'Withdrawal Amt.',
        'Deposit Amt.',
        'Closing Balance',
      ],
      stars,
      ...txns.map((t, i) => [t.date, t.text, t.ref, t.date, t.dr ?? '', t.cr ?? '', L.balances[i]]),
      stars,
      ['*'.repeat(50), '', '', '', '', '', ''],
      ['', '', '', '', '', '', ''],
      ['STATEMENT SUMMARY  :-', '', '', '', '', '', ''],
      ['Opening Balance', 'Debits', 'Credits', 'Closing Bal', '', '', ''],
      [20000, L.debit, L.credit, L.closing, '', '', ''],
      ['Dr Count', 'Cr Count', '', '', '', '', ''],
      [L.drCount, L.crCount, '', '', '', '', ''],
      ['Generated On:', '01-Nov-2026 10:00', '', '', '', '', ''],
      ['---  End Of Statement ---', '', '', '', '', '', ''],
    ],
    undefined,
    { bookType: 'biff8', sheets: ['Sheet 1'] },
  );
}

console.info('fixtures written');
