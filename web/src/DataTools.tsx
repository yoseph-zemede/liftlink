import { useRef, useState } from 'react';
import { api } from './api';
import type { Unit } from './plates';

interface Summary {
  format: 'strong' | 'hevy' | 'generic';
  unit_known: boolean;
  workouts: number;
  sets: number;
  first_date: string;
  last_date: string;
  skipped_rows: number;
  exercises_matched: number;
  exercises_new: number;
  new_exercise_names: string[];
  dry_run: boolean;
  imported?: number;
  duplicates?: number;
}

const SOURCE_NAME = { strong: 'Strong', hevy: 'Hevy', generic: 'FitNotes or generic CSV' } as const;
const MAX_BYTES = 4_000_000;
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

export function DataTools({ unit }: { unit: Unit }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [sourceUnit, setSourceUnit] = useState<Unit>(unit);
  const [preview, setPreview] = useState<Summary | null>(null);
  const [done, setDone] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [exp, setExp] = useState<{ filename: string; csv: string; sets: number } | null>(null);
  const [expMsg, setExpMsg] = useState('');

  async function choose(file: File | undefined) {
    if (!file) return;
    setErr(''); setDone(null); setPreview(null); setCsv(null);
    if (file.size > MAX_BYTES) { setErr('This file is larger than 4 MB. Export it in parts (for example one year at a time) and import each part.'); return; }
    setBusy(true); setFileName(file.name);
    try {
      const text = await file.text();
      const s = await api<Summary>('/import', { body: { csv: text, source_unit: unit, dry_run: true } });
      setCsv(text); setPreview(s);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
    if (fileInput.current) fileInput.current.value = '';
  }

  async function runImport() {
    if (!csv || !preview) return;
    setBusy(true); setErr('');
    try {
      const res = await api<Summary>('/import', { body: { csv, source_unit: preview.unit_known ? undefined : sourceUnit, dry_run: false } });
      setDone(res); setPreview(null); setCsv(null);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  async function prepareExport() {
    setBusy(true); setErr(''); setExpMsg('');
    try { setExp(await api('/export')); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  function download() {
    if (!exp) return;
    const url = URL.createObjectURL(new Blob([exp.csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = exp.filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setExpMsg('If nothing was saved, your Telegram app may block downloads. Use Copy instead and paste it into a notes app or spreadsheet.');
  }

  async function copy() {
    if (!exp) return;
    try { await navigator.clipboard.writeText(exp.csv); setExpMsg('Copied. Paste it into a notes app or spreadsheet.'); }
    catch { setExpMsg('Could not copy automatically. Try Download instead.'); }
  }

  return (
    <>
      <h3>Import from another app</h3>
      <p className="muted">Bring your history from Strong, Hevy or FitNotes. In that app, export your data as CSV, then choose the file here.</p>
      <input ref={fileInput} type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => void choose(e.target.files?.[0])} />
      <button className="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>{busy && !preview ? 'Reading…' : 'Choose a CSV file'}</button>
      {err && <p className="notice" role="alert">{err}</p>}

      {preview && (
        <div className="card">
          <h3>{SOURCE_NAME[preview.format]} file found</h3>
          <p className="muted">{fileName}</p>
          <div className="tiles">
            <div className="tile"><strong>{preview.workouts}</strong><span>workouts</span></div>
            <div className="tile"><strong>{preview.sets.toLocaleString()}</strong><span>sets</span></div>
          </div>
          <p>From {day(preview.first_date)} to {day(preview.last_date)}.</p>
          <p>
            {preview.exercises_matched} exercises match ones we already have.
            {preview.exercises_new > 0 && ` ${preview.exercises_new} will be added as your own exercises${preview.new_exercise_names.length ? `, for example ${preview.new_exercise_names.slice(0, 3).join(', ')}` : ''}.`}
          </p>
          {preview.skipped_rows > 0 && <p className="muted">{preview.skipped_rows} rows were skipped (rest timers, empty or unreadable rows).</p>}
          {!preview.unit_known && (
            <>
              <p>This file does not say which unit it uses. The weights are in:</p>
              <div className="segmented" role="group" aria-label="Unit used in the file">
                {(['kg', 'lb'] as Unit[]).map((u) => (
                  <button key={u} className="seg" aria-pressed={sourceUnit === u} onClick={() => setSourceUnit(u)}>{u}</button>
                ))}
              </div>
              {sourceUnit !== unit && <p className="muted">They will be converted to {unit}.</p>}
            </>
          )}
          <p className="muted">Imported workouts count towards your history and charts but never as new records. Importing the same file twice will not create duplicates.</p>
          <button className="primary" disabled={busy} onClick={runImport}>{busy ? 'Importing…' : `Import ${preview.workouts} workouts`}</button>
          <button className="ghost" disabled={busy} onClick={() => { setPreview(null); setCsv(null); }}>Cancel</button>
        </div>
      )}

      {done && (
        <div className="card result" role="status">
          <h3>Import finished</h3>
          <p><strong>{done.imported}</strong> workouts added{done.duplicates ? `, ${done.duplicates} were already here` : ''}.</p>
          <p className="muted">Open the Progress tab to see your history.</p>
        </div>
      )}

      <h3>Export your data</h3>
      <p className="muted">Every completed set as a CSV file that Strong-style importers can read. Weights are in {unit}.</p>
      {!exp && <button className="secondary" disabled={busy} onClick={prepareExport}>Prepare export</button>}
      {exp && (
        <div className="card">
          <p><strong>{exp.sets.toLocaleString()}</strong> sets ready.</p>
          <div className="row">
            <button className="primary fit" onClick={download}>Download</button>
            <button className="secondary fit" onClick={copy}>Copy</button>
          </div>
          {expMsg && <p className="muted" role="status">{expMsg}</p>}
        </div>
      )}
    </>
  );
}
