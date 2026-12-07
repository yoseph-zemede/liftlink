export interface Point { label: string; value: number }

const W = 320;
const H = 160;
const PAD = { top: 16, right: 12, bottom: 24, left: 12 };

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const fmtBar = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : fmt(n));

/** Line chart on a plain SVG. Colours come from CSS classes so it follows the Telegram theme. */
export function LineChart({ points, unit = '', label, goal }: { points: Point[]; unit?: string; label: string; goal?: number | null }) {
  if (points.length === 0) return <p className="muted">Nothing to chart yet.</p>;
  const values = points.map((p) => p.value);
  if (goal != null) values.push(goal);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (lo === hi) { lo -= 1; hi += 1; }
  const room = (hi - lo) * 0.15;
  lo -= room; hi += room;

  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * innerH;
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const first = points[0];
  const base = H - PAD.bottom;
  const area = `${path} L${x(points.length - 1).toFixed(1)} ${base} L${x(0).toFixed(1)} ${base} Z`;

  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`${label}: from ${fmt(first.value)} to ${fmt(last.value)} ${unit} over ${points.length} sessions`}>
      {[0.33, 0.66].map((f) => <line key={f} className="chart-grid faint" x1={PAD.left} x2={W - PAD.right} y1={PAD.top + innerH * f} y2={PAD.top + innerH * f} />)}
      <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={base} y2={base} />
      {goal != null && (
        <>
          <line className="chart-goal" x1={PAD.left} x2={W - PAD.right} y1={y(goal)} y2={y(goal)} />
          <text className="chart-axis" x={PAD.left + 2} y={y(goal) - 4} textAnchor="start">Goal {fmt(goal)}{unit}</text>
        </>
      )}
      {points.length > 1 && <path className="chart-area" d={area} />}
      {points.length > 1 && <path className="chart-line" d={path} fill="none" />}
      {points.map((p, i) => <circle key={i} className={i === points.length - 1 ? 'chart-dot last' : 'chart-dot'} cx={x(i)} cy={y(p.value)} r={i === points.length - 1 ? 5 : 3.2} />)}
      <text className="chart-label" x={x(points.length - 1)} y={y(last.value) - 9} textAnchor={points.length > 1 ? 'end' : 'middle'}>
        {fmt(last.value)}{unit}
      </text>
      <text className="chart-axis" x={PAD.left} y={H - 6} textAnchor="start">{first.label}</text>
      {points.length > 1 && <text className="chart-axis" x={W - PAD.right} y={H - 6} textAnchor="end">{last.label}</text>}
    </svg>
  );
}

export function BarChart({ items, label }: { items: Point[]; label: string }) {
  if (items.length === 0) return <p className="muted">Nothing to chart yet.</p>;
  const max = Math.max(1, ...items.map((i) => i.value));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / items.length;
  const barW = Math.min(26, slot * 0.58);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`${label}: ${items.map((i) => `${i.label} ${i.value}`).join(', ')}`}>
      <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} />
      {items.map((it, i) => {
        const h = (it.value / max) * innerH;
        const cx = PAD.left + slot * i + slot / 2;
        return (
          <g key={i}>
            <rect className={it.value > 0 ? 'chart-bar' : 'chart-bar empty'} x={cx - barW / 2} y={H - PAD.bottom - Math.max(h, 2)} width={barW} height={Math.max(h, 2)} rx={6} />
            {it.value > 0 && <text className="chart-label" x={cx} y={H - PAD.bottom - h - 5} textAnchor="middle">{fmtBar(it.value)}</text>}
            <text className="chart-axis" x={cx} y={H - 6} textAnchor="middle">{it.label}</text>
          </g>
        );
      })}
    </svg>
  );
}
