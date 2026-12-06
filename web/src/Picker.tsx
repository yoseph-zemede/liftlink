import { ExerciseBrowser, type ExerciseRow } from './Library';

export type Exercise = Pick<ExerciseRow, 'id' | 'name' | 'kind'> & { primary_muscles?: string[] };

/** Full-screen exercise chooser: the same library people browse, with a tap to add. */
export function Picker({ onPick, onClose }: { onPick: (e: Exercise) => void; onClose: () => void }) {
  return (
    <div className="sheet" role="dialog" aria-label="Choose an exercise">
      <div className="row" style={{ marginTop: 0 }}>
        <strong className="grow-text">Choose an exercise</strong>
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
      <ExerciseBrowser onPick={onPick} />
    </div>
  );
}
