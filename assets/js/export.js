// CSV and Excel downloads of whatever table a view is showing.
function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function toCSV(headers, rows, filename) {
  const cell = v => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const text = [headers, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
  download(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }), filename + '.csv');
}

let sheetjs;
function loadSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  sheetjs ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => { sheetjs = null; reject(new Error('엑셀 변환 모듈을 불러오지 못했습니다.')); };
    document.head.append(s);
  });
  return sheetjs;
}

export async function toXLSX(headers, rows, filename, sheet = 'data') {
  const XLSX = await loadSheetJS();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = headers.map((h, i) => ({ wch: Math.max(String(h).length * 2, ...rows.slice(0, 200).map(r => String(r[i] ?? '').length)) + 2 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31));
  XLSX.writeFile(wb, filename + '.xlsx');
}

// Wire a pair of buttons to a getter that returns {headers, rows, filename}.
export function exportButtons(getData) {
  const wrap = document.createElement('span');
  wrap.className = 'actions';
  wrap.innerHTML = '<button type="button" class="btn small" data-x="xlsx">엑셀</button><button type="button" class="btn small" data-x="csv">CSV</button>';
  wrap.addEventListener('click', async e => {
    const kind = e.target.closest('button')?.dataset.x;
    if (!kind) return;
    const { headers, rows, filename } = getData();
    try {
      if (kind === 'csv') toCSV(headers, rows, filename);
      else await toXLSX(headers, rows, filename);
    } catch (err) {
      alert(err.message);
    }
  });
  return wrap;
}
