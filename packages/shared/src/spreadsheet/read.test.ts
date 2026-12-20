import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { readSpreadsheet, SpreadsheetReadError } from '.';

const buf = (u: Uint8Array | number[]) => new Uint8Array(u).buffer as ArrayBuffer;

/** An OLE container shaped like an Office-encrypted .xlsx (EncryptionInfo + EncryptedPackage). */
function encryptedXlsx(): ArrayBuffer {
  const cfb = XLSX.CFB.utils.cfb_new();
  XLSX.CFB.utils.cfb_add(cfb, '/EncryptionInfo', new Uint8Array(64).fill(4));
  XLSX.CFB.utils.cfb_add(cfb, '/EncryptedPackage', new Uint8Array(4096).fill(7));
  return buf(XLSX.CFB.write(cfb, { type: 'array' }) as number[]);
}

function readError(data: ArrayBuffer, name: string): SpreadsheetReadError {
  try {
    readSpreadsheet(data, name);
  } catch (err) {
    expect(err).toBeInstanceOf(SpreadsheetReadError);
    return err as SpreadsheetReadError;
  }
  throw new Error('expected readSpreadsheet to throw');
}

describe('readSpreadsheet errors', () => {
  it('names password protection clearly', () => {
    const e = readError(encryptedXlsx(), 'statement.xlsx');
    expect(e.reason).toBe('password_protected');
    expect(e.message).toMatch(/password-protected/);
  });

  it.each([
    ['a truncated .xlsx (zip)', [0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8], 'bad.xlsx'],
    [
      'a junk OLE .xls',
      [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...Array(600).fill(0)],
      'bad.xls',
    ],
  ])('reports %s as corrupt, not as encrypted', (_, bytes, name) => {
    const e = readError(buf(bytes), name);
    expect(e.reason).toBe('corrupt');
    expect(e.message).toMatch(/couldn't be read/);
  });

  it('still reads a real legacy .xls', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Date', 'Narration'],
        ['01/10/26', 'TEA'],
      ]),
      'S',
    );
    const data = XLSX.write(wb, { type: 'array', bookType: 'biff8' }) as ArrayBuffer;
    expect(readSpreadsheet(data, 'ok.xls')).toEqual([
      ['Date', 'Narration'],
      ['01/10/26', 'TEA'],
    ]);
  });
});
