import type { PolyControl } from '../engine/polyseq/midiMap';

export interface ControlGroup {
  id: 'transport' | 'lanes' | 'families';
  title: string;
  controls: PolyControl[];
}

/** Group Learn controls for display: Transport, Lanes, Families (empty groups dropped). */
export function groupControls(controls: PolyControl[]): ControlGroup[] {
  const groups: ControlGroup[] = [
    { id: 'transport', title: 'Transport', controls: [] },
    { id: 'lanes', title: 'Lanes', controls: [] },
    { id: 'families', title: 'Families', controls: [] },
  ];
  for (const c of controls) {
    const head = c.id.split(':')[0];
    if (head === 'play' || head === 'generative' || head === 'snapshot') groups[0].controls.push(c);
    else if (head === 'laneMute' || head === 'laneSolo' || head === 'evolve') groups[1].controls.push(c);
    else if (head === 'family') groups[2].controls.push(c);
  }
  return groups.filter((g) => g.controls.length > 0);
}

export const CYCLE_CHOICES = [1, 2, 4] as const;

export function formatBeats(cycleBeats: number, cycles: number): string {
  const v = Math.round(cycleBeats * cycles * 100) / 100;
  return `${v} beats`;
}
