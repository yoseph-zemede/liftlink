import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { BarChart, LineChart, type Point } from './Charts';
import { WorkoutList } from './History';
import { MuscleDiagram, type DiagramMode, type MuscleDatum, type MuscleId } from './MuscleDiagram';
import { PhotosPanel } from './Photos';
import { Empty, PageHead, revealAndFocus } from './ui';
import { kgToUnit, unitToKg, type Unit } from './plates';
import { resolveDiagramVariant } from './home';
import { loadDiagramPref } from './store';

type Panel = 'overview' | 'muscles' | 'lifts' | 'history' | 'body' | 'photos';
const PANELS: [Panel, string][] = [
  ['overview', 'Overview'],
  ['muscles', 'Muscles'],
  ['lifts', 'Lifts'],
  ['history', 'History'],
  ['body', 'Body'],
  ['photos', 'Photos'],
];

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
/** Where the data comes from: your own (base ''), or a client's (base '/coach/clients/<id>', read-only). */
interface Scope { base: string; who?: string }
const shown = (e: Error, who?: string) => (who && /not allowed/i.test(e.message) ? `${who} has not shared this with you.` : e.message);

const KIND_LABEL: Record<string, string> = { e1rm: 'est. 1RM', weight: 'heaviest', reps: 'most reps' };
const fmtHours = (mins: number) => (mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`);

function Overview({ unit, base, who }: { unit: string } & Scope) {
  interface MonthRow { month: string; label: string; workouts: number; minutes: number; volume: number }
  interface Stats {
    weeks: { week: string; workouts: number }[];
    months?: MonthRow[];
    week_streak?: number;
    best_streak?: number;
    total_workouts: number;
    workouts_30d: number;
    total_minutes?: number;
    total_volume?: number;
    volume_30d: number;
    pr_count: number;
  }
  interface Rec { exercise_id: string; name: string; kind: string; value: number; achieved_at: string }
  const [stats, setStats] = useState<Stats | null>(null);
  const [records, setRecords] = useState<Rec[]>([]);
  const [metric, setMetric] = useState<'time' | 'volume' | 'workouts'>('time');
  const [err, setErr] = useState('');
  useEffect(() => {
    api<Stats>(`${base}/stats`).then(setStats).catch((e: Error) => setErr(shown(e, who)));
    api<Rec[]>(`${base}/records`).then(setRecords).catch(() => undefined);
  }, [base]);
  if (err) return <p className="notice" role="alert">{err}</p>;
  if (!stats) return <p className="muted">Loading…</p>;
  if (stats.total_workouts === 0) {
    return <Empty icon="progress" title={who ? `${who} has not trained yet` : 'Nothing to show yet'}>{who ? 'Their numbers appear here once they log a workout.' : 'Finish your first workout and your numbers appear here.'}</Empty>;
  }

  const weeks: Point[] = stats.weeks.map((w) => {
    const d = new Date(`${w.week}T00:00:00`);
    return { label: `${d.getDate()}/${d.getMonth() + 1}`, value: w.workouts };
  });
  const months = stats.months ?? [];
  const monthPoints: Point[] = months.map((m) => ({
    label: m.label,
    value: metric === 'time' ? m.minutes : metric === 'volume' ? Math.round(m.volume) : m.workouts,
  }));
  const monthTotal = monthPoints.reduce((s, p) => s + p.value, 0);
  const recent = [...records].sort((a, b) => b.achieved_at.localeCompare(a.achieved_at)).slice(0, 8);
  const streak = stats.week_streak ?? 0;
  const bestStreak = stats.best_streak ?? 0;

  return (
    <>
      <div className="tiles">
        <div className="tile"><strong>{stats.total_workouts}</strong><span>workouts total</span></div>
        <div className="tile">
          <strong>{streak} {streak === 1 ? 'wk' : 'wks'}</strong>
          <span>week streak{bestStreak > streak ? ` (best ${bestStreak})` : ''}</span>
        </div>
        <div className="tile"><strong>{fmtHours(stats.total_minutes ?? 0)}</strong><span>total time</span></div>
        <div className="tile"><strong>{Math.round(stats.total_volume ?? stats.volume_30d).toLocaleString()}</strong><span>{unit} lifted total</span></div>
        <div className="tile"><strong>{stats.workouts_30d}</strong><span>workouts, 30 days</span></div>
        <div className="tile"><strong>{stats.pr_count}</strong><span>records set</span></div>
      </div>

      {months.length > 0 && (
        <>
          <h3>Last 12 months</h3>
          <div className="segmented" role="group" aria-label="12 month metric">
            {([['time', 'Time'], ['volume', 'Volume'], ['workouts', 'Workouts']] as const).map(([k, label]) => (
              <button key={k} className="seg" aria-pressed={metric === k} onClick={() => setMetric(k)}>{label}</button>
            ))}
          </div>
          <p className="muted">
            {metric === 'time'
              ? `${fmtHours(monthTotal)} trained in the last 12 months`
              : metric === 'volume'
                ? `${monthTotal.toLocaleString()} ${unit} lifted in the last 12 months`
                : `${monthTotal} ${monthTotal === 1 ? 'workout' : 'workouts'} in the last 12 months`}
          </p>
          <BarChart items={monthPoints} label={`Last 12 months by ${metric}`} />
        </>
      )}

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

type MuscleRange = 'week' | '30d' | '60d' | '90d' | 'all';
const MUSCLE_RANGES: [MuscleRange, string][] = [['week', 'Week'], ['30d', '30d'], ['60d', '60d'], ['90d', '90d'], ['all', 'All']];
const MUSCLE_MODES: [DiagramMode, string][] = [['balance', 'Balance'], ['fatigue', 'Fatigue'], ['strength', 'Strength']];

interface MuscleResponse {
  range: MuscleRange;
  gender?: string | null;
  total_sets: number;
  push_sets: number;
  pull_sets: number;
  upper_sets: number;
  lower_sets: number;
  muscles: MuscleDatum[];
}

function Muscles({ unit, base, who }: { unit: string } & Scope) {
  const [range, setRange] = useState<MuscleRange>('30d');
  const [mode, setMode] = useState<DiagramMode>('balance');
  const [data, setData] = useState<MuscleResponse | null>(null);
  const [selected, setSelected] = useState<MuscleId | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setErr('');
    api<MuscleResponse>(`${base}/muscles?range=${range}`)
      .then((res) => {
        setData(res);
        setSelected((cur) => {
          if (cur && res.muscles.some((m) => m.id === cur)) return cur;
          const top = [...res.muscles].sort((a, b) => b.sets - a.sets)[0];
          return top?.id ?? 'chest';
        });
      })
      .catch((e: Error) => setErr(shown(e, who)));
  }, [base, range]);

  if (err) return <p className="notice" role="alert">{err}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  const active = data.muscles.find((m) => m.id === selected) ?? data.muscles[0];
  const maxSets = Math.max(1, ...data.muscles.map((m) => m.sets));
  const maxStrength = Math.max(1, ...data.muscles.map((m) => m.strength_e1rm ?? m.strength_weight ?? 0));
  const variant = resolveDiagramVariant(who ? 'auto' : loadDiagramPref(), data.gender);

  return (
    <>
      <div className="segmented" role="group" aria-label="Time range">
        {MUSCLE_RANGES.map(([k, label]) => (
          <button key={k} className="seg" aria-pressed={range === k} onClick={() => setRange(k)}>{label}</button>
        ))}
      </div>

      <div className="segmented" role="group" aria-label="Muscle view">
        {MUSCLE_MODES.map(([k, label]) => (
          <button key={k} className="seg" aria-pressed={mode === k} onClick={() => setMode(k)}>{label}</button>
        ))}
      </div>

      <div className="card">
        <MuscleDiagram muscles={data.muscles} mode={mode} variant={variant} selected={active?.id ?? null} onSelect={setSelected} />
        <p className="hint" style={{ textAlign: 'center', marginTop: 6 }}>
          {mode === 'balance' ? 'Tap a muscle group to see sets worked' : mode === 'fatigue' ? 'Acute fatigue from the last 7 days' : 'Estimated strength from your best sets'}
        </p>
      </div>

      {active && (
        <div className="card">
          <div className="row" style={{ marginTop: 0 }}>
            <h3 style={{ margin: 0 }} className="grow-text">{active.label}</h3>
            <span className={`tag fatigue-${active.fatigue_level.toLowerCase()}`}>{active.fatigue_level} fatigue</span>
          </div>
          <div className="tiles">
            <div className="tile"><strong>{active.sets}</strong><span>sets worked ({active.share}%)</span></div>
            <div className="tile"><strong>{active.fatigue}%</strong><span>{active.last_trained_days == null ? 'not worked yet' : active.last_trained_days === 0 ? 'trained today' : `${active.last_trained_days}d ago`}</span></div>
            <div className="tile">
              <strong>{active.strength_e1rm != null ? `${active.strength_e1rm} ${unit}` : active.strength_weight != null ? `${active.strength_weight} ${unit}` : active.strength_reps != null ? `${active.strength_reps} reps` : '–'}</strong>
              <span>{active.strength_exercise ? `best (${active.strength_exercise})` : 'best strength'}</span>
            </div>
            <div className="tile"><strong>{active.volume.toLocaleString()}</strong><span>{unit} volume</span></div>
          </div>
        </div>
      )}

      {data.total_sets > 0 && (
        <div className="card">
          <h3>Muscle balance</h3>
          <div className="tiles">
            <div className="tile"><strong>{data.push_sets} / {data.pull_sets}</strong><span>push / pull sets</span></div>
            <div className="tile"><strong>{data.upper_sets} / {data.lower_sets}</strong><span>upper / lower sets</span></div>
          </div>
        </div>
      )}

      <h3>All muscle groups</h3>
      <ul className="list">
        {data.muscles.map((m) => {
          const pct = mode === 'fatigue'
            ? m.fatigue
            : mode === 'strength'
              ? Math.round(((m.strength_e1rm ?? m.strength_weight ?? 0) / maxStrength) * 100)
              : Math.round((m.sets / maxSets) * 100);
          const right = mode === 'fatigue'
            ? `${m.fatigue_level} (${m.fatigue}%)`
            : mode === 'strength'
              ? (m.strength_e1rm != null ? `${m.strength_e1rm} ${unit}` : m.strength_weight != null ? `${m.strength_weight} ${unit}` : m.strength_reps != null ? `${m.strength_reps} reps` : '–')
              : `${m.sets} ${m.sets === 1 ? 'set' : 'sets'}${m.share ? ` · ${m.share}%` : ''}`;
          return (
            <li key={m.id}>
              <button className={`muscle-row${selected === m.id ? ' on' : ''}`} onClick={() => setSelected(m.id)}>
                <div className="row" style={{ marginTop: 0 }}>
                  <strong className="grow-text">{m.label}</strong>
                  <span className="muted">{right}</span>
                </div>
                <div className="muscle-bar"><span style={{ width: `${Math.min(100, pct)}%` }} /></div>
              </button>
            </li>
          );
        })}
      </ul>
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
  if (err) return <p className="notice" role="alert">{err}</p>;
  if (lifts.length === 0) return <Empty icon="progress" title="No lifts yet">{who ? `${who} has not logged any lifts.` : 'Log a workout with weights and each lift gets its own chart here.'}</Empty>;
  return (
    <ul className="list">
      {lifts.map((l) => (
        <li key={l.id}><button className="item" onClick={() => setOpen(l)}><span className="grow"><strong>{l.name}</strong><span className="muted">{l.sessions} {l.sessions > 1 ? 'sessions' : 'session'}</span></span></button></li>
      ))}
    </ul>
  );
}

type BodyRange = '1M' | '2M' | '3M' | '1Y';
const BODY_RANGES: [BodyRange, number][] = [['1M', 30], ['2M', 60], ['3M', 90], ['1Y', 365]];

function Body({ base, who, unit }: Scope & { unit: Unit }) {
  interface Entry { day: string; weight_kg: number }
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [range, setRange] = useState<BodyRange>('1M');
  const [goalKg, setGoalKg] = useState<number | null>(null);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState('');
  const [value, setValue] = useState('');
  const [err, setErr] = useState('');
  const [weightErr, setWeightErr] = useState('');
  const [goalErr, setGoalErr] = useState('');
  const weightRef = useRef<HTMLInputElement>(null);
  const goalRef = useRef<HTMLInputElement>(null);

  const load = () => {
    api<Entry[]>(`${base}/body`).then((e) => setEntries([...e].reverse())).catch((e: Error) => { setErr(shown(e, who)); setEntries([]); });
    api<{ target_weight_kg: number | null }>(`${base}/body/goal`).then((g) => setGoalKg(g.target_weight_kg)).catch(() => undefined);
  };
  useEffect(() => { void load(); }, [base]);

  async function save() {
    const typed = Number(value.replace(',', '.'));
    const kg = unitToKg(unit, typed);
    if (!value.trim() || !Number.isFinite(typed) || kg < 20 || kg > 500) {
      setWeightErr(`Enter a realistic body weight in ${unit}.`);
      revealAndFocus(weightRef.current);
      return;
    }
    setWeightErr(''); setErr('');
    try {
      await api('/body', { method: 'PUT', body: { day: new Date().toLocaleDateString('sv-SE'), weight_kg: kg } });
      setValue(''); await load();
    } catch (e) { setWeightErr((e as Error).message); revealAndFocus(weightRef.current); }
  }

  async function saveGoal(clear = false) {
    let nextKg: number | null = null;
    if (!clear) {
      const typed = Number(goalInput.replace(',', '.'));
      const kg = unitToKg(unit, typed);
      if (!goalInput.trim() || !Number.isFinite(typed) || kg < 25 || kg > 400) {
        setGoalErr(`Enter a realistic target weight in ${unit}.`);
        revealAndFocus(goalRef.current);
        return;
      }
      nextKg = kg;
    }
    setGoalErr(''); setErr('');
    try {
      const res = await api<{ target_weight_kg: number | null }>('/body/goal', { method: 'PUT', body: { target_weight_kg: nextKg } });
      setGoalKg(res.target_weight_kg);
      setEditingGoal(false);
    } catch (e) { setGoalErr((e as Error).message); revealAndFocus(goalRef.current); }
  }

  const days = BODY_RANGES.find(([k]) => k === range)![1];
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const filtered = (entries ?? []).filter((e) => e.day >= cutoff);
  const points: Point[] = filtered.map((e) => ({ label: shortDate(`${e.day}T00:00:00`), value: kgToUnit(unit, e.weight_kg) }));
  const latest = entries?.at(-1);
  const rangeFirst = filtered[0];
  const rangeLast = filtered.at(-1);
  const goalUnit = goalKg != null ? kgToUnit(unit, goalKg) : null;

  return (
    <>
      {!who && (
        <>
          <div className="row">
            <input
              ref={weightRef}
              inputMode="decimal"
              className={weightErr ? 'input-err' : undefined}
              placeholder={`Today's weight (${unit})`}
              value={value}
              onChange={(e) => { setValue(e.target.value); if (weightErr) setWeightErr(''); }}
              aria-label={`Body weight in ${unit}`}
            />
            <button className="secondary fit" onClick={save}>Save</button>
          </div>
          {weightErr && <p className="field-err" role="alert">{weightErr}</p>}
        </>
      )}

      <div className="card">
        <div className="row" style={{ marginTop: 0 }}>
          <div className="grow">
            <strong>Goal weight</strong>
            <span className="muted">
              {goalUnit != null
                ? latest
                  ? `${goalUnit} ${unit} (${Math.abs(kgToUnit(unit, latest.weight_kg) - goalUnit).toFixed(1)} ${unit} to go)`
                  : `${goalUnit} ${unit}`
                : 'No goal set'}
            </span>
          </div>
          {!who && !editingGoal && (
            <button className="ghost fit" onClick={() => { setGoalInput(goalUnit != null ? String(goalUnit) : ''); setGoalErr(''); setEditingGoal(true); }}>
              {goalUnit != null ? 'Edit' : 'Set goal'}
            </button>
          )}
        </div>
        {!who && editingGoal && (
          <>
            <div className="row">
              <input
                ref={goalRef}
                inputMode="decimal"
                className={goalErr ? 'input-err' : undefined}
                placeholder={`Target (${unit})`}
                value={goalInput}
                onChange={(e) => { setGoalInput(e.target.value); if (goalErr) setGoalErr(''); }}
                aria-label={`Goal weight in ${unit}`}
              />
              <button className="primary fit" onClick={() => saveGoal(false)}>Save</button>
              {goalUnit != null && <button className="ghost danger fit" onClick={() => saveGoal(true)}>Clear</button>}
              <button className="ghost fit" onClick={() => { setGoalErr(''); setEditingGoal(false); }}>Cancel</button>
            </div>
            {goalErr && <p className="field-err" role="alert">{goalErr}</p>}
          </>
        )}
      </div>

      {err && <p className="notice" role="alert">{err}</p>}

      <div className="segmented" role="group" aria-label="Weight time range">
        {BODY_RANGES.map(([k]) => (
          <button key={k} className="seg" aria-pressed={range === k} onClick={() => setRange(k)}>{k}</button>
        ))}
      </div>

      {filtered.length > 0 && rangeLast && rangeFirst ? (
        <>
          <p className="muted">
            Latest: <strong>{kgToUnit(unit, latest!.weight_kg)} {unit}</strong>
            {filtered.length > 1 && ` (${points.at(-1)!.value - points[0].value > 0 ? '+' : ''}${(points.at(-1)!.value - points[0].value).toFixed(1)} ${unit} in ${range})`}
          </p>
          <LineChart points={points} unit={` ${unit}`} label="Body weight" goal={goalUnit} />
        </>
      ) : entries && !err && (
        <p className="muted pad">
          {entries.length > 0
            ? `No weight entries in the last ${range}. Try a wider range.`
            : who
              ? `${who} has not logged their weight yet.`
              : 'Log your weight to see the trend. A trainer only sees it if you allow that in Settings.'}
        </p>
      )}
    </>
  );
}

export function Progress({ unit, base = '', who }: { unit: string } & Partial<Scope>) {
  const [panel, setPanel] = useState<Panel>('overview');
  return (
    <section>
      {!who && <PageHead title="Status" />}
      <div className="segmented" role="tablist" aria-label="Status sections">
        {PANELS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={panel === key} onClick={() => setPanel(key)}>{label}</button>
        ))}
      </div>
      {panel === 'overview' && <Overview unit={unit} base={base} who={who} />}
      {panel === 'muscles' && <Muscles unit={unit} base={base} who={who} />}
      {panel === 'lifts' && <Lifts unit={unit} base={base} who={who} />}
      {panel === 'history' && <WorkoutList path={`${base}/workouts`} empty={who ? `${who} has no workouts to show yet.` : 'No workouts yet. Finish one and it shows up here.'} readOnly={Boolean(who)} />}
      {panel === 'body' && <Body base={base} who={who} unit={unit as Unit} />}
      {panel === 'photos' && <PhotosPanel base={base} who={who} />}
    </section>
  );
}
