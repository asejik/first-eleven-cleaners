/**
 * One spreadsheet (CSV) cell: quoted when it needs to be, and anything that a spreadsheet would
 * run as a formula (typed-in names and notes included) is kept as text with a leading '.
 */
export const csvCell = (v: string | number): string => {
  const s = String(v);
  const text = /^\s*[=+\-@]/.test(s) ? `'${s}` : s;
  return text !== s || /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const csvLine = (cells: (string | number)[]): string => cells.map(csvCell).join(',');
