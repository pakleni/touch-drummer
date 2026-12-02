import { useEffect, useState } from 'preact/hooks';
import { midiChanges, midiState } from '../input/input.ts';

export function useMidi() {
  const [state, setState] = useState(midiState);
  useEffect(() => {
    const off = midiChanges.on(setState);
    setState(midiState);
    return off;
  }, []);
  return state;
}
