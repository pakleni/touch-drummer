import { t } from '../i18n/index.ts';
import { chooseDevice, KEYBOARD, type MidiState } from '../input/input.ts';
import { useStore } from '../store.ts';

/** What can be played on: one of the kits, all of them at once, or the keyboard. */
export function deviceChoices(midi: MidiState, saved: string) {
  const several = midi.inputs.length > 1;
  const choices = [
    { id: '', name: several ? t('All devices') : (midi.inputs[0]?.name ?? '') },
    ...(several ? midi.inputs : []),
    { id: KEYBOARD, name: t('Keyboard') },
  ];
  // A saved kit that has gone, or that is the only one, shows as the first choice.
  return { choices, value: choices.some((c) => c.id === saved) ? saved : '' };
}

export function DeviceSelect({ midi }: { midi: MidiState }) {
  const { settings } = useStore();
  const { choices, value } = deviceChoices(midi, settings.midiInput);
  return (
    <select value={value} onChange={(e) => chooseDevice(e.currentTarget.value)}>
      {choices.map((c) => (
        <option key={c.id} value={c.id}>{c.name}</option>
      ))}
    </select>
  );
}
