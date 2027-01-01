'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { DOOR_COLUMNS, DOOR_IMPORT_MAX, readDoorRows, type RefusedDoor } from '@/lib/door-lists';
import { salesCell, salesInput, salesSmall } from './AssignmentsPlanner';

/**
 * Load a door list (client 2027-01-01): paste rows from a spreadsheet or choose a CSV file, check
 * it, then load it. "Check the list" saves nothing: it shows how many doors would be added and
 * updated, and every refused row with the reason. The rows are checked again when they're loaded.
 */
interface Result {
  saved: boolean;
  added: number;
  updated: number;
  refused: RefusedDoor[];
}
const SHOWN = 100;

export function DoorListImport({ territories }: { territories: { id: string; name: string }[] }) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [territory, setTerritory] = useState('');
  const [text, setText] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  const { doors, hadHeader, problem } = readDoorRows(text);
  const tooMany = doors.length > DOOR_IMPORT_MAX;
  // Anything typed after a check means the check is out of date
  const change = (value: string) => {
    setText(value);
    setResult(null);
  };

  const send = async (save: boolean) => {
    setBusy(true);
    try {
      const res = await fetch('/api/sales/doors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ territory_id: territory, save, doors }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not read the list.');
      setResult(json as Result);
      if (save) {
        addToast({ type: 'success', title: `${json.added + json.updated} doors loaded.` });
        setText('');
        queryClient.invalidateQueries({ queryKey: ['sales', 'doors'] });
      }
    } catch (e) {
      addToast({ type: 'error', title: save ? 'Not loaded' : 'Not checked', message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2_000_000) {
      addToast({ type: 'error', title: 'File too large', message: 'Load at most 5,000 rows at a time.' });
      return;
    }
    change(await file.text());
  };

  const ready = result ? result.added + result.updated : 0;
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b', marginTop: '16px' }}>
      <h2 style={{ color: '#ffffff', fontSize: '18px', margin: '0 0 4px' }}>Load a door list</h2>
      <p style={{ ...salesSmall, marginBottom: '12px' }}>
        Paste rows from a spreadsheet, or choose a CSV file. Columns: {DOOR_COLUMNS.join(', ')}. With a header row the columns can be in any order. The area must already exist above. Block, type and
        business name can be blank. Loading an address again updates it.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
        <select aria-label="Territory of the door list" style={salesInput} value={territory} disabled={busy} onChange={(e) => { setTerritory(e.target.value); setResult(null); }}>
          <option value="">Territory</option>
          {territories.map((t) => <option key={t.id} value={t.id}>{t.id} {t.name}</option>)}
        </select>
        <label style={{ ...salesSmall, display: 'flex', alignItems: 'center', gap: '6px' }}>
          CSV file
          <input type="file" accept=".csv,.txt,text/csv,text/plain" disabled={busy} style={{ color: '#e2e8f0', fontSize: '13px' }} onChange={(e) => { void readFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>
      <textarea
        aria-label="Door list rows"
        style={{ ...salesInput, width: '100%', boxSizing: 'border-box', minHeight: '140px', fontFamily: 'monospace', whiteSpace: 'pre' }}
        placeholder={'address\tunit\tzip\tarea\tblock\ttype\tbusiness name\n1234 Elm St\t\t75001\tAddison\t1\thome\t'}
        value={text}
        disabled={busy}
        onChange={(e) => change(e.target.value)}
      />
      {problem && <p role="alert" style={{ ...salesSmall, color: '#fde68a', marginTop: '6px' }}>{problem}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginTop: '8px' }}>
        <Button size="sm" variant="secondary" onClick={() => void send(false)} disabled={busy || !territory || doors.length === 0 || tooMany || Boolean(problem)}>Check the list</Button>
        {result && !result.saved && ready > 0 && (
          <Button size="sm" onClick={() => void send(true)} disabled={busy}>Load {ready} door{ready === 1 ? '' : 's'}</Button>
        )}
        <p style={salesSmall}>
          {doors.length === 0 ? 'Nothing pasted yet.' : `${doors.length} row${doors.length === 1 ? '' : 's'}${hadHeader ? ', with a header row' : ', no header row: taken in the order above'}.`}
          {tooMany && ` Load at most ${DOOR_IMPORT_MAX.toLocaleString('en-US')} rows at a time.`}
        </p>
      </div>
      {result && (
        <div role="status" style={{ marginTop: '12px' }}>
          <p style={{ color: '#e2e8f0', fontSize: '14px', margin: '0 0 8px' }}>
            {result.saved ? 'Loaded' : 'Ready to load'}: {result.added} new, {result.updated} updated. {result.refused.length} refused{result.refused.length ? ' (not loaded):' : '.'}
          </p>
          {result.refused.length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {['Line', 'Address', 'Why'].map((h) => <th key={h} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {result.refused.slice(0, SHOWN).map((r) => (
                  <tr key={r.line}>
                    <td style={salesCell}>{r.line}</td>
                    <td style={salesCell}>{r.address}</td>
                    <td style={{ ...salesCell, color: '#fde68a' }}>{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {result.refused.length > SHOWN && <p style={salesSmall}>And {result.refused.length - SHOWN} more. Fix these first, then check again.</p>}
        </div>
      )}
    </Card>
  );
}
