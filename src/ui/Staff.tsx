import { useEffect, useRef, useState } from 'preact/hooks';
import type { BarStatus } from '../core/flow.ts';
import { BAR, type Bar, barMs, type Instrument, PPQ } from '../core/music.ts';
import { spellBar } from '../core/notation.ts';
import type { Hit, Result } from '../core/scoring.ts';
import { t } from '../i18n/index.ts';

type VF = typeof import('vexflow');

/** Positions on the five-line staff, matching the note bar. */
const KEYS: Record<Instrument, string> = {
  crash: 'a/5/x2',
  ride: 'f/5/x2',
  openhat: 'g/5/x2',
  hihat: 'g/5/x2',
  tom1: 'e/5',
  tom2: 'd/5',
  snare: 'c/5',
  floor: 'a/4',
  kick: 'f/4',
  pedal: 'd/4/x2',
};
/** Height of a pad's position on the staff, from the top of its row. The top line is F5, lines 10 apart. */
function padY(inst: Instrument): number {
  const [letter, octave] = KEYS[inst].split('/') as [string, string];
  const steps = 'cdefgab'.indexOf(letter) + Number(octave) * 7;
  return STAVE_Y + 40 + (3 + 5 * 7 - steps) * 5;
}

/** Where a tick falls across a drawn bar. */
function xAt(anchors: { tick: number; x: number }[], tick: number): number {
  let i = anchors.findLastIndex((p) => p.tick <= tick);
  if (i < 0) i = 0;
  const from = anchors[i]!;
  const to = anchors[i + 1];
  return to && to.tick > from.tick ? from.x + ((to.x - from.x) * (tick - from.tick)) / (to.tick - from.tick) : from.x;
}

const STAFF_ORDER: Instrument[] = ['pedal', 'kick', 'floor', 'snare', 'tom2', 'tom1', 'ride', 'hihat', 'openhat', 'crash'];

const ROW_H = 118;
/** Where a stave starts within its row. Its top line is 40 below this. */
const STAVE_Y = 20;
const CLEF_W = 72;
/** Four bars to a line from this width, two from WIDE_PX, and one below that so the notes stay readable. */
const FULL_PX = 860;
const WIDE_PX = 520;
/** The notation is drawn this much smaller than VexFlow's default size, so a whole lesson fits. */
const scaleFor = (perRow: number) => (perRow === 4 ? 0.78 : 0.88);

interface Geometry {
  /** In notation units; the page shows them `scale` times as large. */
  width: number;
  height: number;
  scale: number;
  bars: { index: number; x: number; w: number; row: number; anchors: { tick: number; x: number }[] }[];
  markers: { key: string; x: number; y: number }[];
}

let loading: Promise<VF> | null = null;
const loadVexFlow = () =>
  (loading ??= import('vexflow').then(async (vf) => {
    await document.fonts.ready;
    return vf;
  }));

function draw(vf: VF, host: HTMLDivElement, shown: { index: number; bar: Bar }[], pixels: number, perRow: number): Geometry {
  const { Renderer, Stave, StaveNote, Voice, Formatter, Beam, Tuplet, Dot, Articulation, Annotation, Parenthesis, ModifierPosition, GraceNote, GraceNoteGroup } = vf;
  host.replaceChildren();
  const ink = getComputedStyle(host).getPropertyValue('--notation').trim() || '#191919';
  const inked = { fillStyle: ink, strokeStyle: ink };
  const renderer = new Renderer(host, Renderer.Backends.SVG);
  const scale = scaleFor(perRow);
  const width = pixels / scale;
  const height = Math.ceil(shown.length / perRow) * ROW_H;
  renderer.resize(width, height);
  const context = renderer.getContext();
  context.setFillStyle(ink);
  context.setStrokeStyle(ink);

  const barW = (width - 20 - CLEF_W) / perRow;
  const geometry: Geometry = { width, height, scale, bars: [], markers: [] };

  shown.forEach(({ index, bar }, k) => {
    const row = Math.floor(k / perRow);
    const col = k % perRow;
    const w = col === 0 ? barW + CLEF_W : barW;
    const x = col === 0 ? 10 : 10 + CLEF_W + col * barW;
    const stave = new Stave(x, row * ROW_H + STAVE_Y, w);
    if (col === 0) stave.addClef('percussion');
    if (col === 0 && row === 0) stave.addTimeSignature('4/4');
    stave.setStyle(inked);
    stave.setContext(context).draw();

    const beams: InstanceType<VF['Beam']>[] = [];
    const tuplets: InstanceType<VF['Tuplet']>[] = [];
    const placed: { tick: number; note: InstanceType<VF['StaveNote']>; chord: Bar['notes'] }[] = [];
    const timeline: { tick: number; note: InstanceType<VF['StaveNote']> }[] = [];

    const tickables = spellBar(bar.notes, 0).flatMap((group) => {
      const staveNotes = group.symbols.map((symbol) => {
        const chord = [...symbol.notes].sort((a, b) => STAFF_ORDER.indexOf(a.inst) - STAFF_ORDER.indexOf(b.inst));
        const rest = chord.length === 0;
        const staveNote = new StaveNote({
          keys: rest ? [symbol.duration === 'w' ? 'd/5' : 'b/4'] : chord.map((n) => KEYS[n.inst]),
          duration: symbol.duration + (rest ? 'r' : ''),
          dots: symbol.dotted ? 1 : 0,
          stemDirection: 1,
          clef: 'percussion',
          alignCenter: symbol.duration === 'w',
        });
        if (symbol.dotted) Dot.buildAndAttach([staveNote], { all: true });
        staveNote.setStyle(inked);
        staveNote.setStemStyle(inked);
        staveNote.setFlagStyle(inked);
        chord.forEach((n, i) => {
          if (n.dyn === 'ghost') {
            staveNote.addModifier(new Parenthesis(ModifierPosition.LEFT), i);
            staveNote.addModifier(new Parenthesis(ModifierPosition.RIGHT), i);
          }
          if (n.grace) {
            const graces = Array.from({ length: n.grace }, () => new GraceNote({ keys: [KEYS[n.inst]], duration: n.grace === 1 ? '8' : '16', slash: n.grace === 1 }));
            const group = new GraceNoteGroup(graces, true);
            if (n.grace === 2) group.beamNotes();
            staveNote.addModifier(group, i);
          }
        });
        if (chord.some((n) => n.dyn === 'accent')) staveNote.addModifier(new Articulation('a>').setPosition(ModifierPosition.ABOVE), 0);
        if (chord.some((n) => n.inst === 'openhat')) {
          staveNote.addModifier(new Annotation('o').setVerticalJustification(Annotation.VerticalJustify.TOP), 0);
        }
        if (!rest) placed.push({ tick: symbol.tick, note: staveNote, chord });
        timeline.push({ tick: symbol.tick, note: staveNote });
        return staveNote;
      });
      if (group.triplet) tuplets.push(new Tuplet(staveNotes, { numNotes: 3, notesOccupied: 2 }));
      const beamable = staveNotes.filter((n, i) => !n.isRest() && group.symbols[i]!.length < 12 && group.symbols[i]!.duration !== 'q');
      if (beamable.length > 1) beams.push(new Beam(beamable));
      return staveNotes;
    });

    const voice = new Voice({ numBeats: 4, beatValue: 4 }).setMode(Voice.Mode.SOFT);
    voice.addTickables(tickables);
    new Formatter().joinVoices([voice]).format([voice], Math.max(20, stave.getNoteEndX() - stave.getNoteStartX() - 14));
    voice.draw(context, stave);
    for (const beam of beams) {
      beam.setStyle(inked);
      beam.setContext(context).draw();
    }
    for (const tuplet of tuplets) tuplet.setContext(context).draw();

    // The playhead runs from symbol to symbol, rests included, so it keeps pace with the notation.
    const anchors: { tick: number; x: number }[] = [];
    for (const { tick, note } of timeline) {
      if (anchors.at(-1)?.tick === tick) continue;
      anchors.push({ tick, x: note.getAbsoluteX() + 5 });
    }
    if (anchors[0]?.tick !== 0) anchors.unshift({ tick: 0, x: stave.getNoteStartX() });
    for (const { note, chord } of placed) {
      const ys = note.getYs();
      chord.forEach((n, i) => geometry.markers.push({ key: `${index}:${n.tick}:${n.inst}`, x: note.getAbsoluteX() + 5, y: ys[i]! }));
    }
    geometry.bars.push({ index, x, w, row, anchors });
  });
  // A bar ends where the next one's first symbol is, so the playhead crosses the barline without
  // slowing down. At the end of a line it carries on at the bar's own pace, up to the barline.
  geometry.bars.forEach((b, k) => {
    const next = geometry.bars[k + 1];
    const last = b.anchors.at(-1)!;
    if (next && next.row === b.row) b.anchors.push({ tick: BAR, x: next.anchors[0]!.x });
    else {
      const first = b.anchors[0]!;
      const pace = last.tick > first.tick ? (last.x - first.x) / (last.tick - first.tick) : (b.w - 20) / BAR;
      b.anchors.push({ tick: BAR, x: Math.min(b.x + b.w - 2, last.x + pace * (BAR - last.tick)) });
    }
  });
  const svg = host.querySelector('svg');
  // VexFlow sizes the host to the unscaled notation; the page shows it scaled down.
  host.style.width = '';
  host.style.height = '';
  if (svg) {
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.style.width = `${pixels}px`;
    svg.style.height = `${height * scale}px`;
  }
  return geometry;
}

export interface StaffProps {
  /** Every bar of the lesson, in order. */
  bars: Bar[];
  /** The bar being played, or the first one when nothing is playing. */
  pointer: number;
  status: BarStatus[];
  results: Record<number, Result[]>;
  /** Hits no stroke asked for, per bar, drawn as crosses. */
  extras: Record<number, Hit[]>;
  bpm: number;
  playing: boolean;
  /** Flash the bar being played on every beat. */
  flash: boolean;
  /** The staff registers a function here that moves its playhead. */
  playhead: { current: ((bar: number, tick: number | null) => void) | null };
}

/** The whole lesson, four bars to a line on a wide screen. A phone shows the bar being played and the three after it. */
export function Staff({ bars, pointer, status, results, extras, bpm, playing, flash, playhead }: StaffProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const line = useRef<SVGLineElement>(null);
  const beat = useRef<SVGRectElement>(null);
  const geometry = useRef<Geometry | null>(null);
  const [layout, setLayout] = useState<Geometry | null>(null);
  const [width, setWidth] = useState(0);
  const [theme, setTheme] = useState(0);
  const [error, setError] = useState('');
  const perRow = !width || width >= FULL_PX ? 4 : width >= WIDE_PX ? 2 : 1;
  // Every bar of the lesson, however long. On a phone, one bar to a line, only the next four.
  const count = perRow === 1 ? 4 : bars.length;
  const first = Math.max(0, Math.min(Math.floor(pointer / perRow) * perRow, bars.length - count));
  const shown = bars.slice(first, first + count).map((bar, k) => ({ index: first + k, bar }));

  useEffect(() => {
    const el = wrap.current!;
    const observer = new ResizeObserver(() => setWidth(Math.max(280, Math.floor(el.clientWidth))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const change = () => setTheme((t) => t + 1);
    query.addEventListener('change', change);
    // The light/dark switch in the nav sets data-theme on <html>.
    const observer = new MutationObserver(change);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      query.removeEventListener('change', change);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!width) return;
    let cancelled = false;
    loadVexFlow()
      .then((vf) => {
        if (cancelled || !host.current) return;
        const g = draw(vf, host.current, shown, width, perRow);
        geometry.current = g;
        setLayout(g);
        setError('');
      })
      .catch((e: unknown) => {
        console.error(e);
        setError(t('The notation could not be drawn.'));
      });
    return () => {
      cancelled = true;
    };
  }, [bars, bars.length, first, width, perRow, theme]);

  useEffect(() => {
    playhead.current = (bar, tick) => {
      const g = geometry.current;
      const el = line.current;
      const lit = beat.current;
      if (!g || !el || !lit) return;
      const b = g.bars.find((x) => x.index === bar);
      if (!b || tick === null) {
        el.style.display = 'none';
        lit.style.display = 'none';
        return;
      }
      const x = xAt(b.anchors, tick);
      const top = b.row * ROW_H + STAVE_Y;
      el.style.display = '';
      el.setAttribute('x1', String(x));
      el.setAttribute('x2', String(x));
      el.setAttribute('y1', String(top - 20));
      el.setAttribute('y2', String(top + 70));
      // The first fifth of every beat, the first one brighter.
      const on = flash && tick % PPQ < PPQ * 0.2;
      lit.style.display = on ? '' : 'none';
      if (!on) return;
      lit.classList.toggle('downbeat', tick < PPQ);
      lit.setAttribute('x', String(b.x));
      lit.setAttribute('y', String(top - 16));
      lit.setAttribute('width', String(b.w));
    };
    return () => {
      playhead.current = null;
    };
  });

  const byKey = new Map<string, Result>();
  for (const [index, rs] of Object.entries(results)) for (const r of rs) if (!r.exp.grace) byKey.set(`${index}:${r.exp.note.tick}:${r.exp.note.inst}`, r);

  return (
    <div class="staff" ref={wrap} data-testid="staff">
      {error && <p class="notice">{error}</p>}
      <div class="staff-inner" style={{ height: layout ? layout.height * layout.scale : Math.ceil(count / perRow) * ROW_H * scaleFor(perRow) }}>
        <div ref={host} />
        {layout && (
          <svg class="staff-overlay" viewBox={`0 0 ${layout.width} ${layout.height}`} width={layout.width * layout.scale} height={layout.height * layout.scale} aria-hidden="true">
            {layout.bars.map((b) => {
              const current = playing && b.index === pointer;
              const s = status[b.index];
              const top = b.row * ROW_H + STAVE_Y;
              return (
                <g key={b.index}>
                  {current && <rect class="bar-now" x={b.x} y={top - 16} width={b.w} height={98} rx={6} />}
                  <text class="bar-number" x={b.x + 4} y={top - 6}>{b.index + 1}</text>
                  {s === 'pass' && <text class="bar-mark pass" x={b.x + b.w - 8} y={top - 4} text-anchor="end">✓</text>}
                  {s === 'fail' && <text class="bar-mark fail" x={b.x + b.w - 8} y={top - 4} text-anchor="end">✗</text>}
                </g>
              );
            })}
            {layout.markers.map((m) => {
              const r = byKey.get(m.key);
              if (!r || r.grade === 'pending') return null;
              return <circle key={m.key} class={`mark ${r.grade}`} cx={m.x} cy={m.y} r={9} />;
            })}
            {layout.bars.flatMap((b) =>
              (extras[b.index] ?? []).map((h) => {
                const x = xAt(b.anchors, (h.time / barMs(bpm)) * BAR);
                const y = b.row * ROW_H + padY(h.inst);
                return <path key={`x${b.index}:${h.id ?? h.time}`} class="mark extra" d={`M${x - 6} ${y - 6}L${x + 6} ${y + 6}M${x + 6} ${y - 6}L${x - 6} ${y + 6}`} />;
              }),
            )}
            <rect ref={beat} class="beat-flash" height={98} rx={6} style={{ display: 'none' }} />
            <line ref={line} class="playhead" style={{ display: 'none' }} />
          </svg>
        )}
      </div>
      <ol class="sr-only" data-testid="plan" aria-label={t('The bars of this lesson')}>
        {bars.map((bar, i) => (
          <li key={i} data-bar={i}>
            {bar.notes.map((n) => (
              <span key={`${n.tick}${n.inst}`} data-tick={n.tick} data-inst={n.inst} data-dyn={n.dyn} data-grace={n.grace ?? 0} />
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}
