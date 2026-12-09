// Reads exercise records from other libraries (openGym's catalogue, free-exercise-db) and maps them to our shape.
// The openGym reader accepts several spellings of each field, because its catalogue README was not available when
// this was written; describeFields() shows exactly what was and was not recognised so a mapping can be corrected.

export const CATEGORIES = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Glutes', 'Core', 'Cardio', 'Stretching and mobility', 'Full body', 'Other'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface MappedExercise {
  source: string;
  source_id: string;
  name: string;
  category: Category;
  description: string | null;
  steps: string[];
  equipment: string | null;
  primary_muscles: string[];
  secondary_muscles: string[];
  media_path: string | null;
  media_url?: string | null;
  per_side?: boolean;
  kind: 'weights' | 'bodyweight' | 'timed' | 'cardio';
}

type Raw = Record<string, unknown>;

/** A string from a plain value or a per-language object such as { en: "..." }. */
function str(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(', ') || null;
  if (v && typeof v === 'object') {
    const o = v as Raw;
    return str(o.en ?? o['en-US'] ?? o.default ?? Object.values(o).find((x) => typeof x === 'string'));
  }
  return null;
}

function list(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap((x) => (typeof x === 'string' ? [x.trim()] : [])).filter(Boolean);
  if (v && typeof v === 'object') {
    const o = v as Raw;
    return list(o.en ?? o['en-US'] ?? o.default ?? Object.values(o).find(Array.isArray));
  }
  if (typeof v === 'string') return v.split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean);
  return [];
}

const pick = (r: Raw, ...keys: string[]) => { for (const k of keys) if (r[k] !== undefined && r[k] !== null && r[k] !== '') return r[k]; return undefined; };
const lowerList = (v: unknown) => [...new Set(list(typeof v === 'string' ? [v] : v).map((s) => s.toLowerCase()))];

const BY_BODY_PART: Record<string, Category> = {
  chest: 'Chest', back: 'Back', 'upper back': 'Back', 'lower back': 'Back', shoulders: 'Shoulders', neck: 'Shoulders',
  'upper arms': 'Arms', 'lower arms': 'Arms', arms: 'Arms', biceps: 'Arms', triceps: 'Arms', forearms: 'Arms',
  'upper legs': 'Legs', 'lower legs': 'Legs', legs: 'Legs', quadriceps: 'Legs', hamstrings: 'Legs', calves: 'Legs',
  glutes: 'Glutes', waist: 'Core', abs: 'Core', abdominals: 'Core', core: 'Core', cardio: 'Cardio',
  stretching: 'Stretching and mobility', mobility: 'Stretching and mobility', yoga: 'Stretching and mobility', pilates: 'Stretching and mobility',
  'full body': 'Full body', plyometrics: 'Full body', 'olympic weightlifting': 'Full body', strongman: 'Full body',
};
const BY_MUSCLE: [RegExp, Category][] = [
  [/pector|chest/, 'Chest'], [/lat|trap|rhomboid|erector|spine|upper back|lower back|middle back|back/, 'Back'],
  [/delt|shoulder|rotator/, 'Shoulders'], [/bicep|tricep|forearm|brachial|wrist/, 'Arms'], [/glute/, 'Glutes'],
  [/quad|hamstring|calf|calves|adductor|abductor|hip|thigh|shin|tibial/, 'Legs'], [/abs|abdom|oblique|core|waist/, 'Core'],
  [/cardio/, 'Cardio'],
];

/** One of our categories, from the source's own body part or category, falling back to the muscles worked. */
export function categoryFor(bodyPart: string | null, muscles: string[]): Category {
  const key = (bodyPart ?? '').toLowerCase().trim();
  if (BY_BODY_PART[key]) return BY_BODY_PART[key];
  for (const m of muscles) for (const [re, cat] of BY_MUSCLE) if (re.test(m.toLowerCase())) return cat;
  for (const [re, cat] of BY_MUSCLE) if (key && re.test(key)) return cat;
  return 'Other';
}

function inferKind(name: string, category: Category, equipment: string | null): MappedExercise['kind'] {
  if (category === 'Cardio') return 'cardio';
  if (/\b(plank|hold|hang|wall sit|isometric)\b/i.test(name) || category === 'Stretching and mobility') return 'timed';
  if (!equipment || /body\s*weight|bodyweight|none|no equipment/i.test(equipment)) return 'bodyweight';
  return 'weights';
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const ACRONYMS = new Set(['ez', 'trx', 'kb', 'db', 'bb', 'rdl', 'hiit', 'emom', 'v-bar', 't-bar']);

function formatExerciseName(name: string): string {
  if (name !== name.toLowerCase()) return name;
  return name
    .split(/(\s+)/)
    .map((tok) => {
      if (!tok || /^\s+$/.test(tok)) return tok;
      if (ACRONYMS.has(tok.toLowerCase())) return tok.toUpperCase();
      return tok.replace(/(^|[/(])([a-z])/, (_, p: string, ch: string) => p + ch.toUpperCase());
    })
    .join('');
}

/** Maps one openGym catalogue record. Returns null when there is no usable name. */
export function mapOpenGym(raw: Raw, fallbackId?: string): MappedExercise | null {
  const rawName = str(pick(raw, 'name', 'title', 'names', 'label'));
  if (!rawName) return null;
  const name = formatExerciseName(rawName);
  const primary = lowerList(pick(raw, 'primaryMuscles', 'primary_muscles', 'primary', 'target', 'targetMuscle', 'muscle', 'muscles'));
  const secondary = lowerList(pick(raw, 'secondaryMuscles', 'secondary_muscles', 'secondary', 'synergists'));
  const equipment = str(pick(raw, 'equipment', 'equipments'));
  const rawCategory = str(pick(raw, 'category', 'group'))?.toLowerCase().trim() ?? '';
  const bodyPart = str(pick(raw, 'bodyPart', 'body_part', 'bodypart', 'category', 'group', 'region'));
  const category: Category =
    rawCategory === 'cardio'
      ? 'Cardio'
      : rawCategory === 'stretching' || rawCategory === 'mobility' || rawCategory === 'yoga' || rawCategory === 'pilates'
        ? 'Stretching and mobility'
        : primary.includes('glutes')
          ? 'Glutes'
          : categoryFor(bodyPart, primary);
  const media = str(pick(raw, 'gif', 'gifUrl', 'gif_url', 'animation', 'video', 'videoUrl', 'media', 'image', 'still', 'thumbnail', 'images'));
  const isHold = raw.hold === true || rawCategory === 'isometric';
  const kind = category === 'Cardio'
    ? 'cardio'
    : isHold
      ? 'timed'
      : inferKind(name, category, equipment);
  return {
    source: 'opengym',
    source_id: String(pick(raw, 'id', 'slug', 'uid', 'key') ?? fallbackId ?? slug(name)),
    name,
    category,
    description: str(pick(raw, 'description', 'summary', 'desc', 'overview')),
    steps: list(pick(raw, 'instructions', 'steps', 'howTo', 'how_to')),
    equipment,
    primary_muscles: primary,
    secondary_muscles: secondary.filter((m) => !primary.includes(m)),
    media_path: media,
    kind,
  };
}

/** Maps one free-exercise-db record (public domain): {id, name, category, equipment, primaryMuscles[], instructions[], images[]}. */
export function mapFreeExerciseDb(raw: Raw): MappedExercise | null {
  const name = str(raw.name);
  if (!name) return null;
  const primary = lowerList(raw.primaryMuscles);
  const equipment = str(raw.equipment);
  const category = categoryFor(str(raw.category) === 'strength' ? null : str(raw.category), primary);
  const firstImage = Array.isArray(raw.images) ? (raw.images.find((x) => typeof x === 'string') as string | undefined) : undefined;
  return {
    source: 'free-exercise-db',
    source_id: String(raw.id ?? slug(name)),
    name,
    category,
    description: null,
    steps: list(raw.instructions),
    equipment: equipment && !/^body only$/i.test(equipment) ? equipment : 'body weight',
    primary_muscles: primary,
    secondary_muscles: lowerList(raw.secondaryMuscles).filter((m) => !primary.includes(m)),
    media_path: firstImage ?? null,
    kind: inferKind(name, category, equipment && !/^body only$/i.test(equipment) ? equipment : null),
  };
}

const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/** Extracts an 11-character YouTube video ID from watch, share, shorts, live or embed URLs. */
export function parseYouTubeId(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (!YT_HOSTS.has(u.hostname.toLowerCase())) return null;
  let id: string | null = null;
  if (u.hostname.toLowerCase().endsWith('youtu.be')) {
    id = u.pathname.split('/').filter(Boolean)[0] ?? null;
  } else if (u.pathname === '/watch') {
    id = u.searchParams.get('v');
  } else {
    const m = /^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/.exec(u.pathname);
    if (m) id = m[1];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export const mediaKind = (path: string): 'video' | 'youtube' | 'image' => {
  if (parseYouTubeId(path)) return 'youtube';
  return /\.(mp4|webm|mov|m4v)(\?|$)/i.test(path) ? 'video' : 'image';
};

/** Full address of a media file: YouTube links become privacy-enhanced embed URLs, absolute addresses pass through, relative paths join media base. */
export function mediaUrl(base: string | undefined, path: string | null): string | null {
  if (!path) return null;
  const yt = parseYouTubeId(path);
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt}?rel=0&playsinline=1`;
  if (/^https?:\/\//i.test(path)) return path;
  if (!base) return null;
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`;
}

/** Which keys appeared in a sample of records, so a person can see what was recognised. */
export function describeFields(records: Raw[]): { key: string; seen: number }[] {
  const counts = new Map<string, number>();
  for (const r of records) for (const k of Object.keys(r)) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].map(([key, seen]) => ({ key, seen })).sort((a, b) => b.seen - a.seen);
}
