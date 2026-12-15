import { useEffect, useRef, useState } from "react";
import { played, reshaped, snapped, SLIDER, type Slider } from "./graphSliders.ts";
import { InlineText } from "./MathText.tsx";

/** How often a playing slider moves. */
const PLAY_MS = 100;

type Change = (letter: string, update: (s: Slider) => Slider) => void;

/** A number box for one end of a slider, or its step: what is typed is kept only when it makes sense. */
function Bound({ label, value, onValue }: { label: string; value: number; onValue: (v: number) => void }) {
  return <input type="number" className="graph-slider-bound" value={value} aria-label={label} onChange={(e) => onValue(e.target.valueAsNumber)} />;
}

/** One letter's slider: its value, a play button, and its ends and step to change. */
function SliderRow({ letter, slider, playing, onPlay, onChange }: { letter: string; slider: Slider; playing: boolean; onPlay: () => void; onChange: Change }) {
  const reshape = (change: Partial<Slider>) => onChange(letter, (s) => reshaped(s, change) ?? s);
  return (
    <div className="graph-slider">
      <span className="graph-slider-name">
        <InlineText text={`$${letter}$`} /> = {slider.value}
      </span>
      <button type="button" className="btn secondary small" aria-pressed={playing} aria-label={playing ? `Stop ${letter}` : `Play ${letter}`} onClick={onPlay}>
        {playing ? "⏸" : "▶"}
      </button>
      <Bound label={`Lowest ${letter}`} value={slider.min} onValue={(min) => reshape({ min })} />
      <input
        type="range"
        min={slider.min}
        max={slider.max}
        step={slider.step}
        value={slider.value}
        aria-label={`Value of ${letter}`}
        onChange={(e) => onChange(letter, (s) => ({ ...s, value: snapped(s, e.target.valueAsNumber) }))}
      />
      <Bound label={`Highest ${letter}`} value={slider.max} onValue={(max) => reshape({ max })} />
      <span className="hint">step</span>
      <Bound label={`Step of ${letter}`} value={slider.step} onValue={(step) => reshape({ step })} />
    </div>
  );
}

/**
 * The sliders of the letters given no value (GC1): drag one to see the family of curves, or play it to watch them
 * change, back and forth between its ends.
 */
export function GraphSliders({ letters, sliders, onChange }: { letters: string[]; sliders: Record<string, Slider>; onChange: Change }) {
  const [playing, setPlaying] = useState<string | null>(null);
  /** Which way each playing slider is going. */
  const directions = useRef<Record<string, 1 | -1>>({});
  /** The sliders as last shown, for the next move of the one playing. */
  const latest = useRef(sliders);
  latest.current = sliders;
  const shown = playing !== null && letters.includes(playing) ? playing : null;

  useEffect(() => {
    if (!shown) return;
    const letter = shown;
    const tick = setInterval(() => {
      const next = played(latest.current[letter] ?? SLIDER, directions.current[letter] ?? 1);
      directions.current[letter] = next.direction;
      onChange(letter, (s) => ({ ...s, value: next.value }));
    }, PLAY_MS);
    return () => clearInterval(tick);
  }, [shown, onChange]);

  if (letters.length === 0) return null;
  return (
    <div className="graph-sliders" role="group" aria-label="Sliders for the letters with no value">
      {letters.map((l) => (
        <SliderRow key={l} letter={l} slider={sliders[l] ?? SLIDER} playing={shown === l} onPlay={() => setPlaying(shown === l ? null : l)} onChange={onChange} />
      ))}
    </div>
  );
}
