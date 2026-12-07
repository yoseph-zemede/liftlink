export type MuscleId =
  | 'traps' | 'shoulders' | 'chest' | 'upper_back' | 'serratus'
  | 'biceps' | 'triceps' | 'forearms' | 'abs' | 'obliques'
  | 'lower_back' | 'glutes' | 'quads' | 'hamstrings' | 'adductors'
  | 'hip_flexors' | 'calves' | 'shins';

export type DiagramMode = 'balance' | 'fatigue' | 'strength';

export interface MuscleDatum {
  id: MuscleId;
  label: string;
  sets: number;
  direct_sets: number;
  share: number;
  volume: number;
  fatigue: number;
  fatigue_level: 'Fresh' | 'Light' | 'Moderate' | 'High';
  last_trained_days: number | null;
  strength_e1rm: number | null;
  strength_weight: number | null;
  strength_reps: number | null;
  strength_exercise: string | null;
}

function fillFor(m: MuscleDatum | undefined, mode: DiagramMode, maxSets: number, maxStrength: number): { fill: string; opacity: number } {
  if (!m) return { fill: 'var(--surface-2)', opacity: 1 };
  if (mode === 'fatigue') {
    if (m.fatigue <= 0) return { fill: 'var(--surface-2)', opacity: 1 };
    if (m.fatigue >= 70) return { fill: 'var(--danger)', opacity: 0.45 + (m.fatigue / 100) * 0.5 };
    if (m.fatigue >= 40) return { fill: 'var(--record)', opacity: 0.5 + (m.fatigue / 100) * 0.45 };
    return { fill: 'var(--accent)', opacity: 0.25 + (m.fatigue / 100) * 0.45 };
  }
  if (mode === 'strength') {
    const val = m.strength_e1rm ?? m.strength_weight ?? 0;
    if (val <= 0 || maxStrength <= 0) return { fill: 'var(--surface-2)', opacity: 1 };
    return { fill: 'var(--accent)', opacity: 0.25 + (val / maxStrength) * 0.72 };
  }
  if (m.sets <= 0 || maxSets <= 0) return { fill: 'var(--surface-2)', opacity: 1 };
  return { fill: 'var(--accent)', opacity: 0.22 + (m.sets / maxSets) * 0.75 };
}

/** Interactive front + back anatomical SVG highlighting all 18 muscle groups. */
export function MuscleDiagram({
  muscles,
  mode,
  selected,
  onSelect,
}: {
  muscles: MuscleDatum[];
  mode: DiagramMode;
  selected: MuscleId | null;
  onSelect: (id: MuscleId) => void;
}) {
  const byId = new Map(muscles.map((m) => [m.id, m]));
  const maxSets = Math.max(0, ...muscles.map((m) => m.sets));
  const maxStrength = Math.max(0, ...muscles.map((m) => m.strength_e1rm ?? m.strength_weight ?? 0));

  const part = (id: MuscleId, d: string) => {
    const m = byId.get(id);
    const { fill, opacity } = fillFor(m, mode, maxSets, maxStrength);
    const isSel = selected === id;
    return (
      <path
        d={d}
        fill={fill}
        fillOpacity={opacity}
        stroke={isSel ? 'var(--text)' : 'var(--line-strong)'}
        strokeWidth={isSel ? 2.1 : 1}
        strokeLinejoin="round"
        className="muscle-part"
        role="button"
        tabIndex={0}
        aria-label={m ? `${m.label}: ${m.sets} sets` : id}
        aria-pressed={isSel}
        onClick={() => onSelect(id)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id); } }}
      />
    );
  };

  return (
    <svg className="muscle-svg" viewBox="0 0 340 282" role="img" aria-label="Body muscle diagram, front and back">
      <text x="85" y="13" textAnchor="middle" className="muscle-head">Front</text>
      <text x="255" y="13" textAnchor="middle" className="muscle-head">Back</text>

      {/* Front head + torso outline */}
      <circle cx="85" cy="28" r="12" fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="1" />
      <rect x="80" y="39" width="10" height="7" rx="3" fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="1" />

      {/* Front muscles */}
      {part('traps', 'M79 44 L61 52 L67 57 L81 49 Z M91 44 L109 52 L103 57 L89 49 Z')}
      {part('shoulders', 'M61 52 C50 53 45 61 46 72 L57 73 L61 58 Z M109 52 C120 53 125 61 124 72 L113 73 L109 58 Z')}
      {part('chest', 'M61 56 L84 56 L84 78 C75 79 64 76 59 71 Z M109 56 L86 56 L86 78 C95 79 106 76 111 71 Z')}
      {part('serratus', 'M58 75 L64 79 L63 96 L56 91 Z M112 75 L106 79 L107 96 L114 91 Z')}
      {part('biceps', 'M46 74 L56 75 L54 106 L44 104 Z M124 74 L114 75 L116 106 L126 104 Z')}
      {part('forearms', 'M43 108 L53 109 L48 144 L38 142 Z M127 108 L117 109 L122 144 L132 142 Z')}
      {part('abs', 'M72 80 L98 80 L97 128 L73 128 Z')}
      {part('obliques', 'M60 88 L70 84 L71 127 L62 124 Z M110 88 L100 84 L99 127 L108 124 Z')}
      {part('hip_flexors', 'M62 126 L75 130 L73 145 L60 140 Z M108 126 L95 130 L97 145 L110 140 Z')}
      {part('adductors', 'M76 144 L84 144 L83 185 L73 182 Z M94 144 L86 144 L87 185 L97 182 Z')}
      {part('quads', 'M59 142 L74 144 L73 196 L58 194 Z M111 142 L96 144 L97 196 L112 194 Z')}
      {part('shins', 'M60 202 L73 202 L71 255 L58 255 Z M110 202 L97 202 L99 255 L112 255 Z')}

      {/* Back head + neck */}
      <circle cx="255" cy="28" r="12" fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="1" />

      {/* Back muscles */}
      {part('traps', 'M249 41 L231 52 L241 64 L255 82 L269 64 L279 52 L261 41 Z')}
      {part('shoulders', 'M231 52 C220 53 215 61 216 72 L227 73 L231 59 Z M279 52 C290 53 295 61 294 72 L283 73 L279 59 Z')}
      {part('upper_back', 'M228 62 L241 66 L254 84 L254 106 L234 103 L227 84 Z M282 62 L269 66 L256 84 L256 106 L276 103 L283 84 Z')}
      {part('triceps', 'M216 74 L226 75 L224 106 L214 104 Z M294 74 L284 75 L286 106 L296 104 Z')}
      {part('forearms', 'M213 108 L223 109 L218 144 L208 142 Z M297 108 L287 109 L292 144 L302 142 Z')}
      {part('lower_back', 'M238 106 L272 106 L269 131 L241 131 Z')}
      {part('glutes', 'M231 132 L254 132 L254 159 C242 160 232 156 229 149 Z M279 132 L256 132 L256 159 C268 160 278 156 281 149 Z')}
      {part('hamstrings', 'M230 161 L252 161 L250 198 L232 197 Z M280 161 L258 161 L260 198 L278 197 Z')}
      {part('calves', 'M232 203 L249 203 L246 254 L231 254 Z M278 203 L261 203 L264 254 L279 254 Z')}
    </svg>
  );
}
