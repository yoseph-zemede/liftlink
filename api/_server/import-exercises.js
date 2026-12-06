// Command-line tool: loads an exercise library into the database.
//
//   npm run import:exercises -- --source opengym --path ../openGym --media-dir ../openGym/catalogue/media
//   npm run import:exercises -- --source free-exercise-db --path ../free-exercise-db/dist/exercises.json
//   add --dry-run to see what would be imported without touching the database
//
// It runs on your own computer against DATABASE_URL, reads files from a copy of the library you downloaded, and
// never uploads media anywhere: copy the media folder to your own hosting and set MEDIA_BASE_URL (see the README).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { upsertExercises } from "./exercise-db.js";
import { describeFields, mapFreeExerciseDb, mapOpenGym } from "./exercise-import.js";
const args = new Map();
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++)
    if (argv[i].startsWith('--'))
        args.set(argv[i].slice(2), argv[i + 1]?.startsWith('--') || argv[i + 1] === undefined ? 'true' : argv[++i]);
const source = args.get('source');
const path = args.get('path') ?? '';
const dry = args.has('dry-run');
if ((source !== 'opengym' && source !== 'free-exercise-db') || !path) {
    console.error('Usage: npm run import:exercises -- --source <opengym|free-exercise-db> --path <folder or file> [--media-dir <folder>] [--dry-run]');
    process.exit(1);
}
if (!existsSync(path)) {
    console.error(`Cannot find ${path}`);
    process.exit(1);
}
function jsonFiles(dir) {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory())
            return name === 'node_modules' || name.startsWith('.') ? [] : jsonFiles(full);
        return extname(name).toLowerCase() === '.json' ? [full] : [];
    });
}
/** The folder that holds the per-exercise files. */
function exerciseRoot(base) {
    for (const candidate of [join(base, 'catalogue', 'exercises'), join(base, 'exercises'), base])
        if (existsSync(candidate) && statSync(candidate).isDirectory())
            return candidate;
    return base;
}
const records = [];
const files = statSync(path).isDirectory() ? jsonFiles(source === 'opengym' ? exerciseRoot(path) : path) : [path];
for (const file of files) {
    let data;
    try {
        data = JSON.parse(readFileSync(file, 'utf8'));
    }
    catch {
        console.warn(`Skipped (not valid JSON): ${file}`);
        continue;
    }
    const items = Array.isArray(data) ? data : Array.isArray(data?.exercises) ? data.exercises : [data];
    for (const raw of items)
        if (raw && typeof raw === 'object')
            records.push({ raw: raw, fallback: basename(file, '.json') });
}
const mapped = [];
let skipped = 0;
for (const { raw, fallback } of records) {
    const m = source === 'opengym' ? mapOpenGym(raw, fallback) : mapFreeExerciseDb(raw);
    if (m)
        mapped.push(m);
    else
        skipped++;
}
// Keep a media path only if the file is really there, so the app never points at something missing.
const mediaDir = args.get('media-dir');
let withMedia = 0;
if (mediaDir) {
    for (const m of mapped) {
        const candidates = [m.media_path, ...['gif', 'webp', 'mp4', 'webm', 'jpg', 'png'].map((ext) => `${m.source_id}.${ext}`)].filter((x) => !!x && !/^https?:/i.test(x));
        m.media_path = candidates.find((c) => existsSync(join(mediaDir, c))) ?? null;
        if (m.media_path)
            withMedia++;
    }
}
else
    withMedia = mapped.filter((m) => m.media_path).length;
const perCategory = new Map();
for (const m of mapped)
    perCategory.set(m.category, (perCategory.get(m.category) ?? 0) + 1);
console.log(`\nRead ${files.length} file(s), ${records.length} record(s). Mapped ${mapped.length}, skipped ${skipped} without a name.`);
console.log(`With steps: ${mapped.filter((m) => m.steps.length).length}. With a description: ${mapped.filter((m) => m.description).length}. With media: ${withMedia}${mediaDir ? '' : ' (not checked: no --media-dir)'}.`);
console.log('Categories:', [...perCategory].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', '));
console.log('Fields found in the files:', describeFields(records.map((r) => r.raw)).slice(0, 25).map((f) => `${f.key} (${f.seen})`).join(', '));
if (mapped[0])
    console.log('\nFirst mapped exercise:\n', JSON.stringify(mapped[0], null, 2));
if (mapped.length === 0) {
    console.error('\nNothing could be mapped. Check the "Fields found" line above and send it along so the mapping can be adjusted.');
    process.exit(1);
}
if (dry) {
    console.log('\nDry run: nothing was written.');
    process.exit(0);
}
if (!process.env.DATABASE_URL) {
    console.error('Set DATABASE_URL (for example in server/.env).');
    process.exit(1);
}
const { default: pg } = await import('pg'); // loaded only when writing, so a dry run needs no database driver
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const r = await upsertExercises(client, mapped);
        await client.query('COMMIT');
        console.log(`\nDone. Added ${r.added}, updated ${r.updated}, merged into existing exercises ${r.merged}.`);
    }
    catch (e) {
        await client.query('ROLLBACK');
        throw e;
    }
    finally {
        client.release();
    }
}
finally {
    await pool.end();
}
