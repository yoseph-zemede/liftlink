import { useState } from 'react';
import { api } from './api';
import { STANDARD_PLATES, type Unit } from './plates';
import { loadPlates, savePlates, type PlateSetup } from './store';

export function Settings({ unit, onUnit }: { unit: Unit; onUnit: (u: Unit) => void }) {
  const [setup, setSetup] = useState<PlateSetup>(() => loadPlates(unit));
  const [bar, setBar] = useState(String(setup.bar));
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);

  async function changeUnit(next: Unit) {
    if (next === unit) return;
    const ok = confirm(
      `Switch to ${next}? This changes labels only. Weights you already logged keep their numbers, ` +
      `so only switch if you will log in ${next} from now on.`,
    );
    if (!ok) return;
    try {
      await api('/me', { method: 'PATCH', body: { unit: next } });
      const fresh = loadPlates(next);
      setSetup(fresh); setBar(String(fresh.bar));
      onUnit(next);
    } catch (e) { setErr((e as Error).message); }
  }

  function persist(next: PlateSetup) {
    setSetup(next); savePlates(unit, next); setSaved(true); setTimeout(() => setSaved(false), 1500);
  }

  const togglePlate = (p: number) =>
    persist({ ...setup, plates: setup.plates.includes(p) ? setup.plates.filter((x) => x !== p) : [...setup.plates, p].sort((a, b) => b - a) });

  function saveBar() {
    const v = Number(bar.replace(',', '.'));
    if (!Number.isFinite(v) || v <= 0 || v > 100) { setErr('Enter the bar weight, for example 20.'); return; }
    setErr(''); persist({ ...setup, bar: v });
  }

  return (
    <section>
      <h2>Settings</h2>
      {err && <p className="notice">{err}</p>}

      <h3>Units</h3>
      <div className="segmented" role="group" aria-label="Weight unit">
        {(['kg', 'lb'] as Unit[]).map((u) => (
          <button key={u} aria-pressed={unit === u} className="seg" onClick={() => changeUnit(u)}>{u}</button>
        ))}
      </div>

      <h3>Barbell and plates</h3>
      <p className="muted">Used for the "per side" hint while you log. Saved on this device.</p>
      <div className="row">
        <label className="inline grow">Bar weight ({unit})</label>
        <input inputMode="decimal" className="narrow" value={bar} aria-label={`Bar weight in ${unit}`} onChange={(e) => setBar(e.target.value)} onBlur={saveBar} />
      </div>
      <p className="muted">Plates your gym has</p>
      <div className="chips wrap" role="group" aria-label="Available plates">
        {STANDARD_PLATES[unit].map((p) => (
          <button key={p} className="chip" aria-pressed={setup.plates.includes(p)} onClick={() => togglePlate(p)}>{p}</button>
        ))}
      </div>
      {setup.plates.length === 0 && <p className="notice">No plates selected, so the per-side hint will show only the bar.</p>}
      {saved && <p className="muted" role="status">Saved</p>}
    </section>
  );
}
