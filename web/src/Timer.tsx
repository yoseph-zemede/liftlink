import { useEffect, useRef, useState } from 'react';
import { haptic } from './api';
import { mmss } from './draft';

export interface Rest { endAt: number }

/** Rest countdown. Uses an end timestamp, so it stays correct when the app is backgrounded. */
export function RestTimer({ rest, onChange }: { rest: Rest; onChange: (r: Rest | null) => void }) {
  const [now, setNow] = useState(Date.now());
  const buzzed = useRef(false);
  const left = Math.max(0, Math.ceil((rest.endAt - now) / 1000));

  useEffect(() => { buzzed.current = false; }, [rest.endAt]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (left > 0 || buzzed.current) return;
    buzzed.current = true;
    haptic('success');
    const t = setTimeout(() => onChange(null), 4000);
    return () => clearTimeout(t);
  }, [left]);

  const adjust = (s: number) => onChange({ endAt: Math.max(Date.now() + 1000, rest.endAt + s * 1000) });
  return (
    <div className="rest" role="timer">
      <span className="rest-time">{left > 0 ? mmss(left) : 'Rest over'}</span>
      <button onClick={() => adjust(-15)} aria-label="15 seconds less">−15</button>
      <button onClick={() => adjust(15)} aria-label="15 seconds more">+15</button>
      <button onClick={() => onChange(null)}>Skip</button>
    </div>
  );
}
