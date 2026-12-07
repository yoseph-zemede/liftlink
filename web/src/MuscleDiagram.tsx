export type MuscleId =
  | 'traps' | 'shoulders' | 'chest' | 'upper_back' | 'serratus'
  | 'biceps' | 'triceps' | 'forearms' | 'abs' | 'obliques'
  | 'lower_back' | 'glutes' | 'quads' | 'hamstrings' | 'adductors'
  | 'hip_flexors' | 'calves' | 'shins';

export type DiagramMode = 'balance' | 'fatigue' | 'strength';
export type DiagramVariant = 'male' | 'female';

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

const PATHS: Record<DiagramVariant, Record<'front' | 'back', Partial<Record<MuscleId, string>>>> = {
  male: {
    front: {
      traps: 'M79 44 L61 52 L67 57 L81 49 Z M91 44 L109 52 L103 57 L89 49 Z',
      shoulders: 'M61 52 C50 53 45 61 46 72 L57 73 L61 58 Z M109 52 C120 53 125 61 124 72 L113 73 L109 58 Z',
      chest: 'M61 56 L84 56 L84 78 C75 79 64 76 59 71 Z M109 56 L86 56 L86 78 C95 79 106 76 111 71 Z',
      serratus: 'M58 75 L64 79 L63 96 L56 91 Z M112 75 L106 79 L107 96 L114 91 Z',
      biceps: 'M46 74 L56 75 L54 106 L44 104 Z M124 74 L114 75 L116 106 L126 104 Z',
      forearms: 'M43 108 L53 109 L48 144 L38 142 Z M127 108 L117 109 L122 144 L132 142 Z',
      abs: 'M72 80 L98 80 L97 128 L73 128 Z',
      obliques: 'M60 88 L70 84 L71 127 L62 124 Z M110 88 L100 84 L99 127 L108 124 Z',
      hip_flexors: 'M62 126 L75 130 L73 145 L60 140 Z M108 126 L95 130 L97 145 L110 140 Z',
      adductors: 'M76 144 L84 144 L83 185 L73 182 Z M94 144 L86 144 L87 185 L97 182 Z',
      quads: 'M59 142 L74 144 L73 196 L58 194 Z M111 142 L96 144 L97 196 L112 194 Z',
      shins: 'M60 202 L73 202 L71 255 L58 255 Z M110 202 L97 202 L99 255 L112 255 Z',
    },
    back: {
      traps: 'M249 41 L231 52 L241 64 L255 82 L269 64 L279 52 L261 41 Z',
      shoulders: 'M231 52 C220 53 215 61 216 72 L227 73 L231 59 Z M279 52 C290 53 295 61 294 72 L283 73 L279 59 Z',
      upper_back: 'M228 62 L241 66 L254 84 L254 106 L234 103 L227 84 Z M282 62 L269 66 L256 84 L256 106 L276 103 L283 84 Z',
      triceps: 'M216 74 L226 75 L224 106 L214 104 Z M294 74 L284 75 L286 106 L296 104 Z',
      forearms: 'M213 108 L223 109 L218 144 L208 142 Z M297 108 L287 109 L292 144 L302 142 Z',
      lower_back: 'M238 106 L272 106 L269 131 L241 131 Z',
      glutes: 'M231 132 L254 132 L254 159 C242 160 232 156 229 149 Z M279 132 L256 132 L256 159 C268 160 278 156 281 149 Z',
      hamstrings: 'M230 161 L252 161 L250 198 L232 197 Z M280 161 L258 161 L260 198 L278 197 Z',
      calves: 'M232 203 L249 203 L246 254 L231 254 Z M278 203 L261 203 L264 254 L279 254 Z',
    },
  },
  female: {
    front: {
      traps: 'M80 44 L65 52 L70 57 L82 49 Z M90 44 L105 52 L100 57 L88 49 Z',
      shoulders: 'M65 52 C55 53 51 60 52 71 L61 72 L65 58 Z M105 52 C115 53 119 60 118 71 L109 72 L105 58 Z',
      chest: 'M64 56 L84 56 L84 77 C75 78 65 75 62 69 Z M106 56 L86 56 L86 77 C95 78 105 75 108 69 Z',
      serratus: 'M61 74 L67 78 L66 94 L60 89 Z M109 74 L103 78 L104 94 L110 89 Z',
      biceps: 'M51 73 L60 74 L58 105 L49 103 Z M119 73 L110 74 L112 105 L121 103 Z',
      forearms: 'M48 107 L57 108 L52 142 L43 140 Z M122 107 L113 108 L118 142 L127 140 Z',
      abs: 'M74 79 L96 79 L95 126 L75 126 Z',
      obliques: 'M65 86 L73 83 L74 125 L63 123 Z M105 86 L97 83 L96 125 L107 123 Z',
      hip_flexors: 'M59 124 L75 129 L73 144 L57 139 Z M111 124 L95 129 L97 144 L113 139 Z',
      adductors: 'M76 144 L84 144 L83 185 L73 182 Z M94 144 L86 144 L87 185 L97 182 Z',
      quads: 'M56 140 L74 144 L73 196 L58 194 Z M114 140 L96 144 L97 196 L112 194 Z',
      shins: 'M60 202 L72 202 L70 255 L58 255 Z M110 202 L98 202 L100 255 L112 255 Z',
    },
    back: {
      traps: 'M250 41 L235 52 L243 63 L255 79 L267 63 L275 52 L260 41 Z',
      shoulders: 'M235 52 C225 53 221 60 222 71 L231 72 L235 58 Z M275 52 C285 53 289 60 288 71 L279 72 L275 58 Z',
      upper_back: 'M232 62 L243 65 L254 81 L254 104 L237 101 L231 83 Z M278 62 L267 65 L256 81 L256 104 L273 101 L279 83 Z',
      triceps: 'M221 73 L230 74 L228 105 L219 103 Z M289 73 L280 74 L282 105 L291 103 Z',
      forearms: 'M218 107 L227 108 L222 142 L213 140 Z M292 107 L283 108 L288 142 L297 140 Z',
      lower_back: 'M241 104 L269 104 L267 128 L243 128 Z',
      glutes: 'M228 129 L254 129 L254 161 C240 162 229 156 226 147 Z M282 129 L256 129 L256 161 C270 162 281 156 284 147 Z',
      hamstrings: 'M228 162 L252 162 L250 198 L232 197 Z M282 162 L258 162 L260 198 L278 197 Z',
      calves: 'M232 203 L248 203 L245 254 L231 254 Z M278 203 L262 203 L265 254 L279 254 Z',
    },
  },
};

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

/** Interactive front + back anatomical SVG highlighting all 18 muscle groups in male or female form. */
export function MuscleDiagram({
  muscles,
  mode,
  variant = 'male',
  selected,
  onSelect,
}: {
  muscles: MuscleDatum[];
  mode: DiagramMode;
  variant?: DiagramVariant;
  selected: MuscleId | null;
  onSelect: (id: MuscleId) => void;
}) {
  const byId = new Map(muscles.map((m) => [m.id, m]));
  const maxSets = Math.max(0, ...muscles.map((m) => m.sets));
  const maxStrength = Math.max(0, ...muscles.map((m) => m.strength_e1rm ?? m.strength_weight ?? 0));
  const paths = PATHS[variant];

  const part = (id: MuscleId, d: string) => {
    const m = byId.get(id);
    const { fill, opacity } = fillFor(m, mode, maxSets, maxStrength);
    const isSel = selected === id;
    return (
      <path
        key={id + d.slice(0, 8)}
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

  const headR = variant === 'female' ? 11.5 : 12;

  return (
    <svg className="muscle-svg" viewBox="0 0 340 282" role="img" aria-label={`Body muscle diagram (${variant}), front and back`}>
      <text x="85" y="13" textAnchor="middle" className="muscle-head">Front</text>
      <text x="255" y="13" textAnchor="middle" className="muscle-head">Back</text>

      <circle cx="85" cy="28" r={headR} fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="1" />
      <rect x="80" y="39" width="10" height="7" rx="3" fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="1" />
      {Object.entries(paths.front).map(([id, d]) => part(id as MuscleId, d!))}

      <circle cx="255" cy="28" r={headR} fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="1" />
      {Object.entries(paths.back).map(([id, d]) => part(id as MuscleId, d!))}
    </svg>
  );
}
