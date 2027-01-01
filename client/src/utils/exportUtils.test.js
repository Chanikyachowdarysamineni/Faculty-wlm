import { sanitizeSpreadsheetCell } from './exportUtils';

describe('exportUtils CSV / Excel Formula Injection Protection (CWE-1236)', () => {
  test('neutralizes dangerous formula prefixes while keeping pure numbers safe', () => {
    expect(sanitizeSpreadsheetCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell('+cmd|/C calc!A0')).toBe("'+cmd|/C calc!A0");
    expect(sanitizeSpreadsheetCell('-2+3')).toBe("'-2+3");
    expect(sanitizeSpreadsheetCell('@HYPERLINK("http://evil.com")')).toBe('\'@HYPERLINK("http://evil.com")');
    expect(sanitizeSpreadsheetCell('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeSpreadsheetCell(42)).toBe(42);
    expect(sanitizeSpreadsheetCell('Machine Learning')).toBe('Machine Learning');
  });
});
