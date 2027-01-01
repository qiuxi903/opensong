import XLSX from 'xlsx';

/** 解析 .xlsx/.xls/.csv 缓冲区 → { sheets: [{ name, rows: string[][] } ] } */
export function parseWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheets = wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' })
      .map((r) => (Array.isArray(r) ? r.map((v) => String(v ?? '')) : []));
    return { name, rows };
  });
  return { sheets };
}

/** 二维数组 → TSV */
export function rowsToTsv(rows) {
  return rows.map((r) => r.join('\t')).join('\n');
}
