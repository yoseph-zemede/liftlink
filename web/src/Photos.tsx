import { useEffect, useRef, useState } from 'react';
import { api, apiBlob, haptic } from './api';
import { fitWithin } from './imagefit';
import { Avatar } from './ui';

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

/** Unified user avatar (shared across trainer and trainee views), falling back to initials. */
export function UserAvatar({
  id,
  name,
  has,
  version,
  large,
}: {
  id: string;
  name: string;
  has?: boolean;
  version?: string | number | null;
  large?: boolean;
}) {
  const src = useAuthedImage(has ? `/users/${id}/photo?v=${encodeURIComponent(String(version ?? 0))}` : null);
  if (!src) return <Avatar name={name} large={large} />;
  return <img className={`avatar-img${large ? ' lg' : ''}`} src={src} alt={`${name}, profile picture`} />;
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

function CameraSheet({ onCapture, onFallback, onClose }: { onCapture: (b: Blob) => void; onFallback: () => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setErr('');
    const stop = () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    stop();

    async function start() {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing } }, audio: false });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        await v.play().catch(() => undefined);
      }
      setReady(true);
    }

    start().catch(() => {
      if (!cancelled) setErr('Could not access the camera. Allow camera access or choose a photo from your gallery.');
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [facing]);

  function snap() {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')!.drawImage(v, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) { setErr('Could not capture photo.'); return; }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      onCapture(blob);
    }, 'image/jpeg', 0.9);
  }

  return (
    <div className="sheet" role="dialog" aria-label="Take progress photo">
      <div className="row">
        <strong className="grow-text">Take a photo</strong>
        {!err && (
          <button className="ghost" onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}>
            Flip
          </button>
        )}
        <button className="ghost" onClick={onClose}>Cancel</button>
      </div>
      {err ? (
        <>
          <p className="notice" role="alert">{err}</p>
          <button className="secondary" onClick={onFallback}>Choose a photo instead</button>
        </>
      ) : (
        <>
          <video ref={videoRef} className="camera-view" autoPlay playsInline muted />
          <button className="primary" disabled={!ready} onClick={snap}>{ready ? 'Capture photo' : 'Starting camera…'}</button>
        </>
      )}
    </div>
  );
}

export function PhotosPanel({ base, who }: { base: string; who?: string }) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [open, setOpen] = useState<Photo | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  const load = () => api<Photo[]>(`${base}/photos`).then(setPhotos)
    .catch((e: Error) => { setErr(who && /not allowed/i.test(e.message) ? `${who} has not shared photos with you.` : e.message); setPhotos([]); });
  useEffect(() => { void load(); }, [base]);

  async function upload(file: Blob | undefined) {
    if (!file) return;
    setBusy(true); setErr('');
    try {
      const [image, thumb] = await Promise.all([toJpegBase64(file, 1080, 0.82), toJpegBase64(file, 320, 0.7)]);
      await api('/photos', { body: { taken_on: new Date().toLocaleDateString('sv-SE'), note: note.trim() || null, image_base64: image, thumb_base64: thumb } });
      setNote(''); haptic('success'); await load();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
    if (fileInput.current) fileInput.current.value = '';
    if (cameraInput.current) cameraInput.current.value = '';
  }

  function openCamera() {
    if (typeof navigator.mediaDevices?.getUserMedia === 'function') {
      setCameraOpen(true);
    } else {
      cameraInput.current?.click();
    }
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
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void upload(e.target.files?.[0])} />
          <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />
          <div className="row">
            <button className="secondary fit grow-btn" disabled={busy} onClick={openCamera}>{busy ? 'Uploading…' : 'Take photo'}</button>
            <button className="secondary fit grow-btn" disabled={busy} onClick={() => fileInput.current?.click()}>Choose photo</button>
          </div>
          <p className="muted">Only you can see your photos unless you allow your trainer in Settings.</p>
        </div>
      )}
      {err && <p className="notice" role="alert">{err}</p>}
      {photos && photos.length === 0 && !err && <p className="muted pad">{who ? `${who} has not added photos yet.` : 'No photos yet. Add one to start your timeline.'}</p>}
      <div className="photo-grid">
        {photos?.map((p) => <Tile key={p.id} base={base} photo={p} onOpen={() => setOpen(p)} />)}
      </div>
      {cameraOpen && (
        <CameraSheet
          onClose={() => setCameraOpen(false)}
          onFallback={() => { setCameraOpen(false); fileInput.current?.click(); }}
          onCapture={(blob) => { setCameraOpen(false); void upload(blob); }}
        />
      )}
      {open && <Viewer base={base} photo={open} onClose={() => setOpen(null)} onDelete={who ? undefined : () => remove(open)} />}
    </>
  );
}
