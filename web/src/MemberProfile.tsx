import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { EXPERIENCE_LABELS, GENDER_LABELS, GOAL_LABELS, GOALS, type Goal } from './fitness';
import { cmToUnit, kgToUnit, lengthLabel, unitToCm, unitToKg, type Unit } from './plates';
import { revealAndFocus } from './ui';

export interface MemberProfile {
  birth_date: string | null; gender: keyof typeof GENDER_LABELS | null; height_cm: number | null; target_weight_kg: number | null;
  waist_cm: number | null; chest_cm: number | null; hips_cm: number | null; arm_cm: number | null; thigh_cm: number | null; body_fat_pct: number | null;
  goals: Goal[]; goal_notes: string | null; experience: keyof typeof EXPERIENCE_LABELS | null; days_per_week: number | null; limitations: string | null;
}
interface Loaded { profile: MemberProfile | null; age: number | null; weight_kg: number | null }

const MEASURES = [['waist_cm', 'Waist'], ['chest_cm', 'Chest'], ['hips_cm', 'Hips'], ['arm_cm', 'Arm'], ['thigh_cm', 'Thigh']] as const;
const show = (n: number | null | undefined, f: (v: number) => number) => (n == null ? '' : String(f(n)));

/** A readable summary used on the member's own page and in a coach's client view. */
export function ProfileSummary({ data, unit, weightShared = true }: { data: Loaded; unit: Unit; weightShared?: boolean }) {
  const p = data.profile;
  if (!p) return null;
  const len = lengthLabel(unit);
  const facts: [string, string][] = [];
  if (data.age != null) facts.push(['Age', `${data.age}`]);
  if (p.gender) facts.push(['Gender', GENDER_LABELS[p.gender]]);
  if (p.height_cm != null) facts.push(['Height', `${cmToUnit(unit, p.height_cm)} ${len}`]);
  if (weightShared && data.weight_kg != null) facts.push(['Weight', `${kgToUnit(unit, data.weight_kg)} ${unit}`]);
  if (p.target_weight_kg != null) facts.push(['Target weight', `${kgToUnit(unit, p.target_weight_kg)} ${unit}`]);
  if (p.body_fat_pct != null) facts.push(['Body fat', `${p.body_fat_pct}%`]);
  for (const [k, label] of MEASURES) if (p[k] != null) facts.push([label, `${cmToUnit(unit, p[k]!)} ${len}`]);
  if (p.experience) facts.push(['Experience', EXPERIENCE_LABELS[p.experience]]);
  if (p.days_per_week) facts.push(['Can train', `${p.days_per_week} ${p.days_per_week === 1 ? 'day' : 'days'} a week`]);
  return (
    <>
      {p.goals.length > 0 && <p className="chips-inline">{p.goals.map((g) => <span key={g} className="tag">{GOAL_LABELS[g]}</span>)}</p>}
      {facts.length > 0 && (
        <dl className="facts">
          {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      )}
      {p.goal_notes && <p style={{ marginTop: 10 }}><strong>Goal notes. </strong>{p.goal_notes}</p>}
      {p.limitations && <p className="note warn" style={{ marginTop: 10 }}><strong>Injuries or limitations. </strong>{p.limitations}</p>}
    </>
  );
}

/** The member's own physical profile and goals, as a card with an editor. */
export function MemberProfileCard({ unit, onSaved }: { unit: Unit; onSaved?: () => void }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState(false);
  const load = () => api<Loaded>('/profile').then(setData).catch(() => setData({ profile: null, age: null, weight_kg: null }));
  useEffect(() => { void load(); }, []);

  if (editing && data) return <ProfileEditor unit={unit} data={data} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load(); onSaved?.(); }} />;
  return (
    <div className="card">
      <h3>Your fitness profile</h3>
      {data?.profile ? <ProfileSummary data={data} unit={unit} /> : (
        <p className="muted">Add your measurements and goals. A coach uses them to build a plan that fits you, and only sees them if you allow it.</p>
      )}
      <button className={data?.profile ? 'ghost' : 'primary'} disabled={!data} onClick={() => setEditing(true)}>{data?.profile ? 'Edit profile and goals' : 'Add your details and goals'}</button>
    </div>
  );
}

function ProfileEditor({ unit, data, onClose, onSaved }: { unit: Unit; data: Loaded; onClose: () => void; onSaved: () => void }) {
  const p = data.profile;
  const len = lengthLabel(unit);
  const [f, setF] = useState({
    birth_date: p?.birth_date ?? '', gender: p?.gender ?? '',
    height: show(p?.height_cm, (v) => cmToUnit(unit, v)), weight: show(data.weight_kg, (v) => kgToUnit(unit, v)),
    target: show(p?.target_weight_kg, (v) => kgToUnit(unit, v)), body_fat_pct: p?.body_fat_pct == null ? '' : String(p.body_fat_pct),
    waist_cm: show(p?.waist_cm, (v) => cmToUnit(unit, v)), chest_cm: show(p?.chest_cm, (v) => cmToUnit(unit, v)), hips_cm: show(p?.hips_cm, (v) => cmToUnit(unit, v)),
    arm_cm: show(p?.arm_cm, (v) => cmToUnit(unit, v)), thigh_cm: show(p?.thigh_cm, (v) => cmToUnit(unit, v)),
    goals: p?.goals ?? ([] as Goal[]), goal_notes: p?.goal_notes ?? '', experience: p?.experience ?? '', days: p?.days_per_week ? String(p.days_per_week) : '', limitations: p?.limitations ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [fieldErr, setFieldErr] = useState<Partial<Record<keyof typeof f, string>>>({});
  const fieldRefs = useRef<Partial<Record<keyof typeof f, HTMLInputElement | null>>>({});
  const set = (k: keyof typeof f, v: string) => {
    setF((cur) => ({ ...cur, [k]: v }));
    if (fieldErr[k]) setFieldErr((cur) => ({ ...cur, [k]: undefined }));
  };
  const num = (v: string) => {
    const s = v.trim().replace(',', '.');
    if (s === '') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  };
  const toCm = (v: string) => {
    const n = num(v);
    if (n === null) return null;
    return Number.isFinite(n) ? unitToCm(unit, n) : v.trim();
  };
  const toKg = (v: string) => {
    const n = num(v);
    if (n === null) return null;
    return Number.isFinite(n) ? unitToKg(unit, n) : v.trim();
  };
  const rawNum = (v: string) => {
    const n = num(v);
    if (n === null) return null;
    return Number.isFinite(n) ? n : v.trim();
  };

  async function save() {
    setErr('');
    const numKeys: [keyof typeof f, string][] = [
      ['height', 'Height'], ['weight', 'Weight'], ['target', 'Target weight'], ['body_fat_pct', 'Body fat'],
      ['waist_cm', 'Waist'], ['chest_cm', 'Chest'], ['hips_cm', 'Hips'], ['arm_cm', 'Arm'], ['thigh_cm', 'Thigh'],
    ];
    for (const [k, label] of numKeys) {
      const n = num(f[k] as string);
      if (n !== null && !Number.isFinite(n)) {
        setFieldErr({ [k]: `Enter a valid number for ${label.toLowerCase()}.` });
        revealAndFocus(fieldRefs.current[k] ?? null);
        return;
      }
    }
    setFieldErr({});
    setBusy(true);
    try {
      await api('/profile', {
        method: 'PUT',
        body: {
          birth_date: f.birth_date || null, gender: f.gender || null, height_cm: toCm(f.height), weight_kg: toKg(f.weight), weight_day: new Date().toLocaleDateString('sv-SE'),
          target_weight_kg: toKg(f.target), body_fat_pct: rawNum(f.body_fat_pct),
          waist_cm: toCm(f.waist_cm), chest_cm: toCm(f.chest_cm), hips_cm: toCm(f.hips_cm), arm_cm: toCm(f.arm_cm), thigh_cm: toCm(f.thigh_cm),
          goals: f.goals, goal_notes: f.goal_notes || null, experience: f.experience || null, days_per_week: f.days || null, limitations: f.limitations || null,
        },
      });
      onSaved();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  const field = (label: string, key: keyof typeof f, unitLabel?: string, mode: 'decimal' | 'numeric' = 'decimal') => (
    <label className="field half">
      <span>{label}{unitLabel ? ` (${unitLabel})` : ''}</span>
      <input
        ref={(el) => { fieldRefs.current[key] = el; }}
        className={fieldErr[key] ? 'input-err' : undefined}
        inputMode={mode}
        value={f[key] as string}
        onChange={(e) => set(key, e.target.value)}
      />
      {fieldErr[key] && <p className="field-err" role="alert">{fieldErr[key]}</p>}
    </label>
  );

  return (
    <div className="sheet" role="dialog" aria-label="Edit fitness profile">
      <div className="row" style={{ marginTop: 0 }}>
        <strong className="grow-text">Fitness profile</strong>
        <button className="ghost" onClick={onClose}>Cancel</button>
      </div>
      <p className="muted">Everything here is optional. Share what helps a coach plan for you.</p>

      <h3>About you</h3>
      <div className="two">
        <label className="field half"><span>Date of birth</span><input type="date" value={f.birth_date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set('birth_date', e.target.value)} /></label>
        <label className="field half">
          <span>Gender</span>
          <select value={f.gender} onChange={(e) => set('gender', e.target.value)}>
            <option value="">Not set</option>
            {Object.entries(GENDER_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        {field('Height', 'height', len)}
        {field('Weight today', 'weight', unit)}
        {field('Target weight', 'target', unit)}
        {field('Body fat', 'body_fat_pct', '%')}
      </div>

      <h3>Measurements</h3>
      <div className="two">
        {MEASURES.map(([k, label]) => field(label, k, len))}
      </div>

      <h3>Your goals</h3>
      <div className="chips wrap" role="group" aria-label="Goals">
        {GOALS.map((g) => (
          <button key={g} className="chip" aria-pressed={f.goals.includes(g)} onClick={() => setF((cur) => ({ ...cur, goals: cur.goals.includes(g) ? cur.goals.filter((x) => x !== g) : [...cur.goals, g] }))}>{GOAL_LABELS[g]}</button>
        ))}
      </div>
      <label className="field"><span>Anything else about your goals</span><textarea value={f.goal_notes} maxLength={500} placeholder="For example, I want to run a 10 km race in spring" onChange={(e) => set('goal_notes', e.target.value)} /></label>

      <h3>Training</h3>
      <p className="muted">Experience</p>
      <div className="segmented" role="group" aria-label="Experience">
        {Object.entries(EXPERIENCE_LABELS).map(([k, label]) => <button key={k} className="seg" aria-pressed={f.experience === k} onClick={() => set('experience', f.experience === k ? '' : k)}>{label}</button>)}
      </div>
      <p className="muted">Days a week you can train</p>
      <div className="chips wrap" role="group" aria-label="Days per week">
        {[1, 2, 3, 4, 5, 6, 7].map((d) => <button key={d} className="chip" aria-pressed={f.days === String(d)} onClick={() => set('days', f.days === String(d) ? '' : String(d))}>{d}</button>)}
      </div>
      <label className="field"><span>Injuries or limitations</span><textarea value={f.limitations} maxLength={500} placeholder="For example, a sore left knee" onChange={(e) => set('limitations', e.target.value)} /></label>

      {err && <p className="notice" role="alert">{err}</p>}
      <button className="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save profile'}</button>
    </div>
  );
}

/** A coach's view of one client's profile, only if the client shares it. */
export function ClientProfile({ clientId, name, unit }: { clientId: string; name: string; unit: Unit }) {
  const [d, setD] = useState<(Loaded & { weight_shared: boolean; guidance: string[] }) | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<Loaded & { weight_shared: boolean; guidance: string[] }>(`/coach/clients/${clientId}/profile`).then(setD)
      .catch((e: Error) => setErr(/not allowed/i.test(e.message) ? `${name} has not shared their fitness profile with you.` : e.message));
  }, [clientId]);
  if (err) return <p className="notice" role="alert">{err}</p>;
  if (!d) return null;
  if (!d.profile) return <div className="card"><h3>Profile and goals</h3><p className="muted">{name} has not filled in their fitness profile yet.</p></div>;
  return (
    <div className="card">
      <h3>Profile and goals</h3>
      <ProfileSummary data={d} unit={unit} weightShared={d.weight_shared} />
      {!d.weight_shared && <p className="hint">Current weight is hidden because {name} does not share body weight.</p>}
      {d.guidance.length > 0 && (
        <>
          <h3>Starting points for a plan</h3>
          <ul className="bullets">{d.guidance.map((g) => <li key={g}>{g}</li>)}</ul>
          <p className="hint">General guidance based on their goals. It is not medical advice.</p>
        </>
      )}
    </div>
  );
}
