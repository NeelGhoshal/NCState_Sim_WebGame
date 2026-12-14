// Background music player. Synthesizes the original tracks in src/audio/tracks.ts with the Web
// Audio API: soft electric piano, pads, plucks, bass and light drums, scheduled a fraction of a
// second ahead on a timer, so it never touches the frame loop. Starts on the first click or key
// press (browsers block sound before that). The choice and volume are kept in localStorage.
import { ctx, bus } from '../core';
import { TRACK_BY_ID, melodyBar, midiToHz, trackFor, type MusicChoice, type Track } from './tracks';

interface Prefs { choice: MusicChoice; volume: number }
const PREF_KEY = 'campus-sim:music';
const LOOKAHEAD = 0.15; // seconds of notes scheduled ahead
const FADE = 0.9;       // seconds to fade between tracks

let prefs: Prefs = loadPrefs();
let ac: AudioContext | null = null;
let master: GainNode | null = null;
let trackGain: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let crackle: AudioBufferSourceNode | null = null;
let current: Track | null = null;
let nextTime = 0, step = 0, bar = 0;
let melody: [number, number][] = [];
let switching = false;

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Prefs>;
      return { choice: typeof p.choice === 'string' ? p.choice : 'auto', volume: typeof p.volume === 'number' ? Math.max(0, Math.min(1, p.volume)) : 0.5 };
    }
  } catch { /* private mode or blocked storage: defaults */ }
  return { choice: 'auto', volume: 0.5 };
}
function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* not saved; still works */ } }

export const musicPrefs = (): Prefs => ({ ...prefs });
/** The track playing now, or null when silent. */
export const nowPlaying = (): Track | null => current;

export function setMusicChoice(choice: MusicChoice) {
  prefs.choice = choice;
  savePrefs();
  start();
  sync();
}

export function setMusicVolume(v: number) {
  prefs.volume = Math.max(0, Math.min(1, v));
  savePrefs();
  if (ac && master) master.gain.setTargetAtTime(prefs.volume * 0.6, ac.currentTime, 0.05);
}

// ------------------------------------------------------------ setup

function start() {
  if (ac) { if (ac.state === 'suspended') void ac.resume(); return; }
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  ac = new Ctor();
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 3;
  master = ac.createGain();
  master.gain.value = prefs.volume * 0.6;
  trackGain = ac.createGain();
  trackGain.gain.value = 0;
  trackGain.connect(master).connect(comp).connect(ac.destination);
  noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  setInterval(tick, 30);
  sync();
}

/** Plays what the choice and the time of day call for, fading between tracks. */
function sync() {
  if (!ac || !trackGain || switching) return;
  const want = trackFor(prefs.choice, ctx.state?.minute ?? 8 * 60);
  if ((want ?? null) === (current?.id ?? null)) return;
  const t = ac.currentTime;
  switching = true;
  trackGain.gain.cancelScheduledValues(t);
  trackGain.gain.setValueAtTime(trackGain.gain.value, t);
  trackGain.gain.linearRampToValueAtTime(0, t + (current ? FADE : 0.01));
  setTimeout(() => {
    switching = false;
    stopCrackle();
    current = want ? TRACK_BY_ID[want] : null;
    if (!current || !ac || !trackGain) { bus.emit('music'); return; }
    nextTime = ac.currentTime + 0.05; step = 0; bar = 0; melody = melodyBar(current, 0);
    if (current.crackle) startCrackle();
    const now = ac.currentTime;
    trackGain.gain.cancelScheduledValues(now);
    trackGain.gain.setValueAtTime(0, now);
    trackGain.gain.linearRampToValueAtTime(1, now + FADE);
    bus.emit('music');
    // The choice may have changed again while fading
    sync();
  }, (current ? FADE : 0.01) * 1000 + 30);
}

// ------------------------------------------------------------ scheduling

function tick() {
  if (!ac || !current) return;
  const t = current;
  const sixteenth = 60 / t.bpm / 4;
  while (nextTime < ac.currentTime + LOOKAHEAD) {
    const swing = step % 2 === 1 ? t.swing * sixteenth : 0;
    playStep(t, bar, step, nextTime + swing, sixteenth);
    nextTime += sixteenth;
    if (++step === 16) { step = 0; bar++; melody = melodyBar(t, bar); }
  }
}

function playStep(t: Track, barIdx: number, s: number, time: number, sixteenth: number) {
  const b = t.bars[barIdx % t.bars.length];
  const barLen = sixteenth * 16;
  // Chords
  if (t.keys === 'pad' && s === 0) for (const n of b.chord) pad(n, time, barLen * 1.05);
  if (t.keys === 'epiano' && (s === 0 || s === 10)) for (const n of b.chord) epiano(n, time, s === 0 ? sixteenth * 9 : sixteenth * 6, 0.07);
  if (t.arp > 0 && s % (16 / t.arp) === 0) {
    const idx = Math.floor(s / (16 / t.arp));
    const tones = b.chord.concat(b.chord.map((n) => n + 12));
    const n = tones[(idx * 2 + (barIdx % 2)) % tones.length];
    if (t.keys === 'pluck') pluck(n, time, 0.09); else bell(n + 12, time, 0.035);
  }
  // Bass: the root on the downbeat, and a push into beat three
  if (s === 0) bass(b.bass, time, sixteenth * 7);
  if (s === 8 || (t.swing > 0.15 && s === 7)) bass(s === 8 && t.arp === 8 ? b.bass + 7 : b.bass, time, sixteenth * 5);
  // Drums
  if (t.drums.kick[s] === 'x') kick(time);
  if (t.drums.snare[s] === 'x') snare(time);
  if (t.drums.hat[s] === 'x') hat(time, s % 4 === 2 ? 0.05 : 0.03);
  // Melody
  for (const [ms, n] of melody) {
    if (ms !== s) continue;
    if (t.melody.voice === 'bell') bell(n, time, 0.06);
    else if (t.melody.voice === 'pluck') pluck(n, time, 0.08);
    else epiano(n, time, sixteenth * 3, 0.08);
  }
}

// ------------------------------------------------------------ instruments

function env(g: GainNode, time: number, peak: number, attack: number, hold: number, release: number) {
  g.gain.setValueAtTime(0.0001, time);
  g.gain.exponentialRampToValueAtTime(peak, time + attack);
  g.gain.setValueAtTime(peak, time + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, time + attack + hold + release);
}

function voice(type: OscillatorType, freq: number, time: number, end: number, out: AudioNode, detune = 0) {
  const o = ac!.createOscillator();
  o.type = type; o.frequency.value = freq; o.detune.value = detune;
  o.connect(out); o.start(time); o.stop(end);
}

function lowpass(freq: number, q = 0.7) {
  const f = ac!.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = freq; f.Q.value = q;
  return f;
}

/** Soft electric piano: sine with a little triangle, gentle decay. */
function epiano(n: number, time: number, dur: number, peak: number) {
  const g = ac!.createGain(), f = lowpass(2200);
  f.connect(g).connect(trackGain!);
  env(g, time, peak, 0.01, dur * 0.3, dur * 0.9);
  const end = time + dur * 1.3 + 0.1;
  voice('sine', midiToHz(n), time, end, f);
  voice('triangle', midiToHz(n), time, end, f, 4);
}

/** Warm pad: two detuned saws through a low filter, slow attack. */
function pad(n: number, time: number, dur: number) {
  const g = ac!.createGain(), f = lowpass(700);
  f.connect(g).connect(trackGain!);
  env(g, time, 0.035, 0.6, Math.max(0.1, dur - 1.2), 0.9);
  const end = time + dur + 0.3;
  voice('sawtooth', midiToHz(n), time, end, f, -7);
  voice('sawtooth', midiToHz(n), time, end, f, 7);
}

/** Plucked string: bright triangle that closes fast. */
function pluck(n: number, time: number, peak: number) {
  const g = ac!.createGain(), f = lowpass(3000);
  f.frequency.setValueAtTime(3200, time);
  f.frequency.exponentialRampToValueAtTime(600, time + 0.25);
  f.connect(g).connect(trackGain!);
  env(g, time, peak, 0.005, 0.02, 0.35);
  voice('triangle', midiToHz(n), time, time + 0.5, f);
}

/** Small bell: sine plus a quiet overtone, long ring. */
function bell(n: number, time: number, peak: number) {
  const g = ac!.createGain();
  g.connect(trackGain!);
  env(g, time, peak, 0.005, 0.02, 1.1);
  voice('sine', midiToHz(n), time, time + 1.3, g);
  const g2 = ac!.createGain();
  g2.connect(trackGain!);
  env(g2, time, peak * 0.25, 0.005, 0.01, 0.4);
  voice('sine', midiToHz(n) * 3, time, time + 0.5, g2);
}

function bass(n: number, time: number, dur: number) {
  const g = ac!.createGain(), f = lowpass(320);
  f.connect(g).connect(trackGain!);
  env(g, time, 0.16, 0.01, dur * 0.5, dur * 0.6);
  const end = time + dur * 1.2 + 0.05;
  voice('sine', midiToHz(n), time, end, f);
  voice('square', midiToHz(n), time, end, lowpassInto(f, 180));
}

function lowpassInto(dest: AudioNode, freq: number) {
  const f = lowpass(freq);
  const g = ac!.createGain();
  g.gain.value = 0.25;
  f.connect(g).connect(dest);
  return f;
}

function kick(time: number) {
  const o = ac!.createOscillator(), g = ac!.createGain();
  o.frequency.setValueAtTime(110, time);
  o.frequency.exponentialRampToValueAtTime(42, time + 0.18);
  g.gain.setValueAtTime(0.32, time);
  g.gain.exponentialRampToValueAtTime(0.0001, time + 0.35);
  o.connect(g).connect(trackGain!);
  o.start(time); o.stop(time + 0.4);
}

function noise(time: number, dur: number, filterType: BiquadFilterType, freq: number, peak: number) {
  const src = ac!.createBufferSource();
  src.buffer = noiseBuf;
  const f = ac!.createBiquadFilter();
  f.type = filterType; f.frequency.value = freq;
  const g = ac!.createGain();
  g.gain.setValueAtTime(peak, time);
  g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  src.connect(f).connect(g).connect(trackGain!);
  src.start(time, Math.random() * 0.5); src.stop(time + dur + 0.02);
}

function snare(time: number) {
  noise(time, 0.16, 'bandpass', 1800, 0.12);
  const o = ac!.createOscillator(), g = ac!.createGain();
  o.frequency.value = 190;
  g.gain.setValueAtTime(0.06, time);
  g.gain.exponentialRampToValueAtTime(0.0001, time + 0.1);
  o.connect(g).connect(trackGain!);
  o.start(time); o.stop(time + 0.12);
}

function hat(time: number, peak: number) { noise(time, 0.045, 'highpass', 7500, peak); }

/** A quiet bed of record crackle for the lo-fi track. */
function startCrackle() {
  if (!ac || !noiseBuf || !trackGain) return;
  const src = ac.createBufferSource();
  src.buffer = noiseBuf; src.loop = true;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = 2500; f.Q.value = 0.6;
  const g = ac.createGain();
  g.gain.value = 0.012;
  src.connect(f).connect(g).connect(trackGain);
  src.start();
  crackle = src;
}
function stopCrackle() { try { crackle?.stop(); } catch { /* already stopped */ } crackle = null; }

// ------------------------------------------------------------ wiring

/** Starts on the first click or key press (browsers block sound until then), and follows the clock. */
export function initMusic() {
  const kick0 = () => { start(); if (ac && ac.state === 'running') { window.removeEventListener('pointerdown', kick0); window.removeEventListener('keydown', kick0); } };
  window.addEventListener('pointerdown', kick0);
  window.addEventListener('keydown', kick0);
  // Auto follows the time of day; checked as the clock moves
  bus.on('state', sync);
  // Quiet when the tab is hidden
  document.addEventListener('visibilitychange', () => {
    if (!ac) return;
    if (document.hidden) void ac.suspend(); else void ac.resume();
  });
}
