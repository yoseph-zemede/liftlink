import { useEffect, useRef, useState } from 'react';
import { api, apiBlob, haptic } from './api';
import { fitWithin } from './imagefit';

interface Photo { id: string; taken_on: string; note: string | null }

/** Loads an image through the authenticated API and exposes it as a temporary object URL. */
export function useAuthedImage(path: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setUrl(null); return; }
    let cancelled = false;
    let made = '';
    apiBlob(path).then((b) => { if (!cancelled) { made = URL.createObjectURL(b); setUrl(made); } }).catch(() => undefined);
    return () => { cancelled = true; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  return url;
}

/** Re-encodes a picked image as a JPEG no larger than `maxDim`, returned as base64 without the data: prefix. */
export async function toJpegBase64(file: Blob, maxDim: number, quality: number): Promise<string> {
  const bitmap = await createImageBitmap(file); // applies the camera's rotation
  const { width, height } = fitWithin(bitmap.width, bitmap.height, maxDim);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('Could not process this image.');
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error('Could not read this image.'));
    r.readAsDataURL(blob);
  });
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function Tile({ base, photo, onOpen }: { base: string; photo: Photo; onOpen: () => void }) {
  const src = useAuthedImage(`${base}/photos/${photo.id}/image?size=thumb`);
  return (
    <button className="photo-tile" onClick={onOpen} aria-label={`Photo from ${fmtDay(photo.taken_on)}`}>
      {src ? <img src={src} alt="" className="photo" /> : <span className="photo placeholder" />}
      <span className="photo-date">{new Date(`${photo.taken_on}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
    </button>
  );
}

function Viewer({ base, photo, onClose, onDelete }: { base: string; photo: Photo; onClose: () => void; onDelete?: () => void }) {
  const src = useAuthedImage(`${base}/photos/${photo.id}/image`);
  return (
    <div className="sheet" role="dialog" aria-label="Progress photo">
      <div className="row">
        <strong className="grow-text">{fmtDay(photo.taken_on)}</strong>
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
      {src ? <img src={src} alt={`Progress photo from ${fmtDay(photo.taken_on)}`} className="photo-full" /> : <p className="muted">Loading…</p>}
      {photo.note && <p>{photo.note}</p>}
      {onDelete && <button className="ghost danger" onClick={onDelete}>Delete this photo</button>}
    </div>
  );
}

export function PhotosPanel({ base, who }: { base: string; who?: string }) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [open, setOpen] = useState<Photo | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const load = () => api<Photo[]>(`${base}/photos`).then(setPhotos)
    .catch((e: Error) => { setErr(who && /not allowed/i.test(e.message) ? `${who} has not shared photos with you.` : e.message); setPhotos([]); });
  useEffect(() => { void load(); }, [base]);

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true); setErr('');
    try {
      const [image, thumb] = await Promise.all([toJpegBase64(file, 1080, 0.82), toJpegBase64(file, 320, 0.7)]);
      await api('/photos', { body: { taken_on: new Date().toLocaleDateString('sv-SE'), note: note.trim() || null, image_base64: image, thumb_base64: thumb } });
      setNote(''); haptic('success'); await load();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
    if (fileInput.current) fileInput.current.value = '';
  }

  async function remove(p: Photo) {
    if (!confirm('Delete this photo? This cannot be undone.')) return;
    setErr('');
    try {
      await api(`/photos/${p.id}`, { method: 'DELETE' });
      setOpen(null);
      void load();
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <>
      {!who && (
        <div className="card">
          <input placeholder="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="Photo note" />
          <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />
          <button className="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>{busy ? 'Uploading…' : 'Add a photo'}</button>
          <p className="muted">Only you can see your photos unless you allow your trainer in the Coach tab.</p>
        </div>
      )}
      {err && <p className="notice">{err}</p>}
      {photos && photos.length === 0 && !err && <p className="muted pad">{who ? `${who} has not added photos yet.` : 'No photos yet. Add one to start your timeline.'}</p>}
      <div className="photo-grid">
        {photos?.map((p) => <Tile key={p.id} base={base} photo={p} onOpen={() => setOpen(p)} />)}
      </div>
      {open && <Viewer base={base} photo={open} onClose={() => setOpen(null)} onDelete={who ? undefined : () => remove(open)} />}
    </>
  );
}
