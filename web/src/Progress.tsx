import { useEffect, useState } from 'react';
import { api } from './api';
import { BarChart, LineChart, type Point } from './Charts';
import { WorkoutList } from './History';
import { PhotosPanel } from './Photos';
import { Empty, PageHead } from './ui';
import { kgToUnit, unitToKg, type Unit } from './plates';

type Panel = 'overview' | 'lifts' | 'history' | 'body' | 'photos';
const PANELS: [Panel, string][] = [['overview', 'Overview'], ['lifts', 'Lifts'], ['history', 'History'], ['body', 'Body'], ['photos', 'Photos']];

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
/** Where the data comes from: your own (base ''), or a client's (base '/coach/clients/<id>', read-only). */
interface Scope { base: string; who?: string }
const shown = (e: Error, who?: string) => (who && /not allowed/i.test(e.message) ? `${who} has not shared this with you.` : e.message);

const KIND_LABEL: Record<string, string> = { e1rm: 'est. 1RM', weight: 'heaviest', reps: 'most reps' };

function Overview({ unit, base, who }: { unit: string } & Scope) {
  interface Stats { weeks: { week: string; workouts: number }[]; total_workouts: number; workouts_30d: number; volume_30d: number; pr_count: number }
  interface Rec { exercise_id: string; name: string; kind: string; value: number; achieved_at: string }
  const [stats, setStats] = useState<Stats | null>(null);
  const [records, setRecords] = useState<Rec[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<Stats>(`${base}/stats`).then(setStats).catch((e: Error) => setErr(shown(e, who)));
    api<Rec[]>(`${base}/records`).then(setRecords).catch(() => undefined);
  }, [base]);
  if (err) return <p className="notice">{err}</p>;
  if (!stats) return <p className="muted">Loading…</p>;
  if (stats.total_workouts === 0) {
    return <Empty icon="progress" title={who ? `${who} has not trained yet` : 'Nothing to show yet'}>{who ? 'Their numbers appear here once they log a workout.' : 'Finish your first workout and your numbers appear here.'}</Empty>;
  }

  const weeks: Point[] = stats.weeks.map((w) => {
    const d = new Date(`${w.week}T00:00:00`);
    return { label: `${d.getDate()}/${d.getMonth() + 1}`, value: w.workouts };
  });
  const recent = [...records].sort((a, b) => b.achieved_at.localeCompare(a.achieved_at)).slice(0, 8);
  return (
    <>
      <div className="tiles">
        <div className="tile"><strong>{stats.workouts_30d}</strong><span>workouts, 30 days</span></div>
        <div className="tile"><strong>{Math.round(stats.volume_30d).toLocaleString()}</strong><span>{unit} lifted, 30 days</span></div>
        <div className="tile"><strong>{stats.total_workouts}</strong><span>workouts in total</span></div>
        <div className="tile"><strong>{stats.pr_count}</strong><span>records set</span></div>
      </div>
      <h3>Workouts per week</h3>
      <BarChart items={weeks} label="Workouts per week, last 8 weeks" />
      {recent.length > 0 && (
        <>
          <h3>Personal records</h3>
          <ul className="list">
            {recent.map((r, i) => (
              <li className="rec" key={i}>
                <span className="grow"><strong>{r.name}</strong><span className="muted">{KIND_LABEL[r.kind] ?? r.kind}</span></span>
                <b>{r.value}{r.kind === 'reps' ? '' : ` ${unit}`}</b>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Lifts({ unit, base, who }: { unit: string } & Scope) {
  interface Lift { id: string; name: string; kind: string; sessions: number }
  interface Pt { date: string; e1rm: number; top_weight: number; top_reps: number; volume: number }
  const [lifts, setLifts] = useState<Lift[] | null>(null);
  const [open, setOpen] = useState<Lift | null>(null);
  const [pts, setPts] = useState<Pt[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Lift[]>(`${base}/progress`).then(setLifts).catch((e: Error) => { setErr(shown(e, who)); setLifts([]); }); }, [base]);
  useEffect(() => { if (open) { setPts(null); api<Pt[]>(`${base}/progress/${open.id}`).then(setPts).catch(() => setPts([])); } }, [open, base]);

  if (open) {
    const reps = open.kind === 'bodyweight';
    const points: Point[] = (pts ?? []).map((p) => ({ label: shortDate(p.date), value: reps ? p.top_reps : p.e1rm }));
    const best = points.length ? Math.max(...points.map((p) => p.value)) : 0;
    const last = points.at(-1)?.value ?? 0;
    return (
      <>
        <button className="ghost" onClick={() => setOpen(null)}>Back to lifts</button>
        <h2>{open.name}</h2>
        <p className="muted">{reps ? 'Most reps in a session' : `Estimated one-rep max (${unit})`}</p>
        {pts === null ? <p className="muted">Loading…</p> : <LineChart points={points} unit={reps ? '' : unit} label={open.name} />}
        {pts && pts.length > 0 && (
          <div className="tiles">
            <div className="tile"><strong>{best}</strong><span>best</span></div>
            <div className="tile"><strong>{last}</strong><span>latest</span></div>
            <div className="tile"><strong>{pts.length}</strong><span>sessions</span></div>
            <div className="tile"><strong>{Math.round(pts.at(-1)!.volume)}</strong><span>latest volume</span></div>
          </div>
        )}
      </>
    );
  }
  if (!lifts) return <p className="muted">Loading…</p>;
  if (err) return <p className="notice">{err}</p>;
  if (lifts.length === 0) return <Empty icon="progress" title="No lifts yet">{who ? `${who} has not logged any lifts.` : 'Log a workout with weights and each lift gets its own chart here.'}</Empty>;
  return (
    <ul className="list">
      {lifts.map((l) => (
        <li key={l.id}><button className="item" onClick={() => setOpen(l)}><span className="grow"><strong>{l.name}</strong><span className="muted">{l.sessions} {l.sessions > 1 ? 'sessions' : 'session'}</span></span></button></li>
      ))}
    </ul>
  );
}

function Body({ base, who, unit }: Scope & { unit: Unit }) {
  interface Entry { day: string; weight_kg: number }
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [value, setValue] = useState('');
  const [err, setErr] = useState('');
  const load = () => api<Entry[]>(`${base}/body`).then((e) => setEntries([...e].reverse())).catch((e: Error) => { setErr(shown(e, who)); setEntries([]); });
  useEffect(() => { void load(); }, [base]);

  async function save() {
    const typed = Number(value.replace(',', '.'));
    const kg = unitToKg(unit, typed);
    if (!Number.isFinite(typed) || kg < 20 || kg > 500) { setErr(`Enter a realistic body weight in ${unit}.`); return; }
    setErr('');
    try {
      await api('/body', { method: 'PUT', body: { day: new Date().toLocaleDateString('sv-SE'), weight_kg: kg } });
      setValue(''); await load();
    } catch (e) { setErr((e as Error).message); }
  }

  const points: Point[] = (entries ?? []).map((e) => ({ label: shortDate(`${e.day}T00:00:00`), value: kgToUnit(unit, e.weight_kg) }));
  const latest = entries?.at(-1);
  const first = entries?.[0];
  return (
    <>
      {!who && (
        <div className="row">
          <input inputMode="decimal" placeholder={`Today's weight (${unit})`} value={value} onChange={(e) => setValue(e.target.value)}  aria-label={`Body weight in ${unit}`} />
          <button className="secondary fit" onClick={save}>Save</button>
        </div>
      )}
      {err && <p className="notice">{err}</p>}
      {entries && entries.length > 0 && latest && first && (
        <>
          <p className="muted">Latest: <strong>{kgToUnit(unit, latest.weight_kg)} {unit}</strong>
            {entries.length > 1 && ` (${points.at(-1)!.value - points[0].value > 0 ? '+' : ''}${(points.at(-1)!.value - points[0].value).toFixed(1)} ${unit} since ${shortDate(`${first.day}T00:00:00`)})`}</p>
          <LineChart points={points} unit={` ${unit}`} label="Body weight" />
        </>
      )}
      {entries && entries.length === 0 && !err && (
        <p className="muted pad">{who ? `${who} has not logged their weight yet.` : 'Log your weight to see the trend. A trainer only sees it if you allow that in Settings.'}</p>
      )}
    </>
  );
}

export function Progress({ unit, base = '', who }: { unit: string } & Partial<Scope>) {
  const [panel, setPanel] = useState<Panel>('overview');
  return (
    <section>
      {!who && <PageHead title="Progress" />}
      <div className="segmented" role="tablist" aria-label="Progress sections">
        {PANELS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={panel === key} onClick={() => setPanel(key)}>{label}</button>
        ))}
      </div>
      {panel === 'overview' && <Overview unit={unit} base={base} who={who} />}
      {panel === 'lifts' && <Lifts unit={unit} base={base} who={who} />}
      {panel === 'history' && <WorkoutList path={`${base}/workouts`} empty={who ? `${who} has no workouts to show yet.` : 'No workouts yet. Finish one and it shows up here.'} readOnly={Boolean(who)} />}
      {panel === 'body' && <Body base={base} who={who} unit={unit as Unit} />}
      {panel === 'photos' && <PhotosPanel base={base} who={who} />}
    </section>
  );
}
