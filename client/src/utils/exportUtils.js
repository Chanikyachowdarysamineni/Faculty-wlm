const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

const safeValue = (value) => (value === null || value === undefined ? '' : value);

/**
 * Neutralize spreadsheet / CSV formula injection (CWE-1236) on untrusted string cells.
 * Numeric values stay numeric so spreadsheets preserve arithmetic/formatting safely.
 */
export const sanitizeSpreadsheetCell = (val) => {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  const str = String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (FORMULA_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
};

const buildMatrix = (columns, rows, sanitizeCells = true) => {
  const headers = columns.map(c => (sanitizeCells ? sanitizeSpreadsheetCell(c.header) : c.header));
  const body = rows.map((row, i) =>
    columns.map((c) => {
      const raw = safeValue(typeof c.value === 'function' ? c.value(row, i) : row[c.key]);
      return sanitizeCells ? sanitizeSpreadsheetCell(raw) : raw;
    })
  );
  return { headers, body };
};

const inferMimeType = (fileName = '', fallback = 'application/octet-stream') => {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return fallback;
};

const blobToBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read export data.'));
    reader.readAsDataURL(blob);
  });

/**
 * Download or natively save & share a Blob across Web browsers and Capacitor Android.
 */
export const downloadBlob = async (blob, fileName) => {
  if (!blob) throw new Error('No data available to export.');
  const cleanName = String(fileName || `export_${Date.now()}`).trim();
  const rawMime = (blob.type || inferMimeType(cleanName)).split(';')[0].trim();
  const mimeType = rawMime || inferMimeType(cleanName);

  if (typeof window !== 'undefined' && window.AndroidExporter?.saveAndShareFile) {
    const base64 = await blobToBase64(blob);
    const status = window.AndroidExporter.saveAndShareFile(base64, cleanName, mimeType);
    if (typeof status === 'string' && status.startsWith('ERROR:')) {
      throw new Error(status.slice('ERROR:'.length));
    }
    return;
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = cleanName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};

/**
 * Print or Save-as-PDF an HTML document across Web browsers and Capacitor Android.
 */
export const printHtmlContent = (htmlContent, jobName = 'Document') => {
  if (typeof window !== 'undefined' && window.AndroidExporter?.printHtml) {
    window.AndroidExporter.printHtml(htmlContent, jobName);
    return;
  }

  const w = window.open('', '', 'width=900,height=700');
  if (w) {
    w.document.write(htmlContent);
    w.document.close();
    w.focus();
    w.print();
    w.close();
    return;
  }

  // Fallback for popup-blocked mobile browsers using a hidden iframe
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(htmlContent);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => document.body.removeChild(iframe), 1000);
    }, 250);
  }
};

export const exportAsCSV = ({ fileName, columns, rows }) => {
  const { headers, body } = buildMatrix(columns, rows, true);
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [headers.map(esc).join(','), ...body.map(r => r.map(esc).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  return downloadBlob(blob, fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
};

export const exportAsExcel = async ({ fileName, columns, rows, sheetName = 'Sheet1' }) => {
  const XLSX = await import('xlsx');
  const mappedRows = rows.map((row, i) => {
    const out = {};
    columns.forEach((c) => {
      out[c.header] = sanitizeSpreadsheetCell(
        safeValue(typeof c.value === 'function' ? c.value(row, i) : row[c.key])
      );
    });
    return out;
  });

  const worksheet = XLSX.utils.json_to_sheet(mappedRows);

  // Auto-fit column widths
  const colWidths = columns.map(c => {
    let maxLen = (c.header || '').length;
    mappedRows.forEach(r => {
      const valLen = String(r[c.header] || '').length;
      if (valLen > maxLen) maxLen = valLen;
    });
    return { wch: Math.min(Math.max(maxLen + 3, 10), 40) };
  });
  worksheet['!cols'] = colWidths;

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  const finalName = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  const arrayBuf = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([arrayBuf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return downloadBlob(blob, finalName);
};

export const exportAsPDF = async ({ fileName, title, columns, rows }) => {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const { headers, body } = buildMatrix(columns, rows);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(12);
  doc.text(title || fileName, 40, 32);
  autoTable(doc, {
    startY: 46,
    head: [headers],
    body,
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [30, 41, 59] },
  });
  const finalName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  const pdfBlob = doc.output('blob');
  return downloadBlob(pdfBlob, finalName);
};
