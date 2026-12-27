"use client";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

const PRESETS = ["#171717", "#525252", "#a3a3a3", "#e5e5e5", "#ffffff", "#dc2626", "#ea580c", "#ca8a04", "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#db2777", "#9333ea"];

type Hsv = { h: number; s: number; v: number };

export function normalizeHex(value: string | null | undefined): string | null {
  const match = /^#?([0-9a-f]{6})$/i.exec((value ?? "").trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

function hexToHsv(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let h = 0;
  if (delta) h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { h: (h * 60 + 360) % 360, s: max ? delta / max : 0, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** Swatch button + hex field; the swatch opens a popover with a colour area, hue slider and presets. */
export function ColorField({ id, label, value, disabled = false, onChange }: { disabled?: boolean; id: string; label: string; value: string | null | undefined; onChange: (hex: string) => void }) {
  const hex = normalizeHex(value) ?? "#171717";
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(hex));
  const [text, setText] = useState(hex);
  const area = useRef<HTMLDivElement>(null);

  // Follow outside changes (saved data loading) without fighting the user's own edits.
  useEffect(() => {
    setText(hex);
    setHsv(current => (hsvToHex(current) === hex ? current : hexToHsv(hex)));
  }, [hex]);

  const commit = (next: Hsv) => {
    setHsv(next);
    const nextHex = hsvToHex(next);
    setText(nextHex);
    if (nextHex !== hex) onChange(nextHex);
  };
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = area.current!.getBoundingClientRect();
    commit({ ...hsv, s: clamp((event.clientX - box.left) / box.width), v: 1 - clamp((event.clientY - box.top) / box.height) });
  };
  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const move = ({ ArrowLeft: ["s", -step], ArrowRight: ["s", step], ArrowUp: ["v", step], ArrowDown: ["v", -step] } as Record<string, ["s" | "v", number]>)[event.key];
    if (!move) return;
    event.preventDefault();
    commit({ ...hsv, [move[0]]: clamp(hsv[move[0]] + move[1]) });
  };
  const current = hsvToHex(hsv);

  return (
    <div className="color-field">
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="color-swatch" disabled={disabled} style={{ ["--swatch" as string]: hex }} aria-label={`Choose ${label.toLowerCase()}`} />
        </PopoverTrigger>
        <PopoverContent align="start" className="color-popover" aria-label={label}>
          <div
            ref={area}
            className="color-area"
            role="slider"
            tabIndex={0}
            aria-label="Saturation and brightness"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsv.v * 100)}
            aria-valuetext={current}
            style={{ ["--hue" as string]: `hsl(${Math.round(hsv.h)} 100% 50%)` }}
            onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); pick(event); }}
            onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event); }}
            onKeyDown={nudge}
          >
            <span className="color-area-handle" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, ["--swatch" as string]: current }} />
          </div>
          <input className="hue-slider" type="range" min={0} max={359} aria-label="Hue" value={Math.round(hsv.h)} onChange={event => commit({ ...hsv, h: Number(event.target.value) })} />
          <div className="color-presets">
            {PRESETS.map(preset => (
              <button key={preset} type="button" className="color-preset" style={{ ["--swatch" as string]: preset }} aria-label={preset} aria-pressed={preset === hex} onClick={() => commit(hexToHsv(preset))} />
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <Input
        id={id}
        className="color-hex"
        disabled={disabled}
        value={text}
        maxLength={7}
        spellCheck={false}
        autoComplete="off"
        onChange={event => {
          setText(event.target.value);
          const next = normalizeHex(event.target.value);
          if (next) { setHsv(hexToHsv(next)); if (next !== hex) onChange(next); }
        }}
        onBlur={() => setText(hex)}
      />
    </div>
  );
}
