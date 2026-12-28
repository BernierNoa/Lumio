import type { LumyOrbStyle, LumyStatusSummary } from '@lumio/protocol';
import { useEffect, useRef } from 'react';
import type { VoicePhase } from '../voice/voice-controller';

export type PresenceMode =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'working'
  | 'speaking'
  | 'waiting_approval';

export interface LumyPresenceCoreProps {
  style: LumyOrbStyle;
  status: LumyStatusSummary;
  voicePhase: VoicePhase;
  audioLevel: number;
  name: string;
  size?: 'hero' | 'dock';
  onClick?: () => void;
  ariaLabel?: string;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface SphereMesh {
  points: Vec3[];
  edges: Array<[number, number]>;
}

/** Construit une sphère de Fibonacci reliée par arêtes proches (inspirée de JARVIS orb.js). */
function buildFibonacciMesh(n: number): SphereMesh {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const points: Vec3[] = [];
  const edges: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    points.push({ x: Math.cos(golden * i) * r, y, z: Math.sin(golden * i) * r });
  }
  const nearSq = 18 / n;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    for (let j = i + 1; j < n; j++) {
      const b = points[j]!;
      const d2 = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
      if (d2 < nearSq) edges.push([i, j]);
    }
  }
  return { points, edges };
}

const MESH_LARGE = buildFibonacciMesh(148);
const MESH_SMALL = buildFibonacciMesh(58);

interface Pose {
  spin: number;
  swell: number;
  wave: number;
  ring: number;
  light: number;
}

const POSES: Record<PresenceMode, Pose> = {
  idle: { spin: 0.14, swell: 0, wave: 0.02, ring: 0, light: 0.8 },
  listening: { spin: 0.28, swell: 0.05, wave: 0.28, ring: 0, light: 1 },
  transcribing: { spin: 0.8, swell: -0.09, wave: 0.08, ring: 0.25, light: 0.95 },
  working: { spin: 1.05, swell: -0.04, wave: 0.06, ring: 0.92, light: 1 },
  speaking: { spin: 0.42, swell: 0.07, wave: 0.22, ring: 0.06, light: 1 },
  waiting_approval: { spin: 0.2, swell: 0.08, wave: 0.04, ring: 0, light: 1 },
};

export function resolvePresenceMode(
  status: LumyStatusSummary,
  voicePhase: VoicePhase,
): PresenceMode {
  if (status === 'waiting_approval') return 'waiting_approval';
  if (voicePhase === 'speaking') return 'speaking';
  if (voicePhase === 'listening') return 'listening';
  if (voicePhase === 'transcribing') return 'transcribing';
  if (voicePhase === 'thinking' || status === 'working') return 'working';
  return 'idle';
}

function readThemeColor(el: HTMLElement, mode: PresenceMode): { primary: string; core: string } {
  const cs = getComputedStyle(el);
  const fg = cs.getPropertyValue('--color-fg').trim() || '#f4f6fa';
  if (mode === 'waiting_approval') {
    const warn = cs.getPropertyValue('--color-warn').trim() || '#fbbf24';
    return { primary: warn, core: fg };
  }
  const accent = cs.getPropertyValue('--accent').trim() || cs.color || '#ffa94d';
  return { primary: accent, core: fg };
}

function drawOrbStyle(
  ctx: CanvasRenderingContext2D,
  size: number,
  t: number,
  turn: number,
  pose: Pose,
  mode: PresenceMode,
  energy: number,
  primary: string,
  core: string,
) {
  const mid = size / 2;
  const R = size * 0.31 * (1 + pose.swell + energy * 0.08);
  const mesh = size > 130 ? MESH_LARGE : MESH_SMALL;
  const fine = Math.max(0.7, size / 210);

  // Halo atmosphérique central
  const aura = ctx.createRadialGradient(mid, mid, 0, mid, mid, R * 1.55);
  aura.addColorStop(0, primary);
  aura.addColorStop(0.45, primary);
  aura.addColorStop(1, 'transparent');
  ctx.save();
  ctx.globalAlpha = (0.16 + energy * 0.14) * pose.light;
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(mid, mid, R * 1.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Anneaux acoustiques subtils en écoute / parole
  if (mode === 'listening' || mode === 'speaking') {
    for (let k = 0; k < 2; k++) {
      const p = (t * (mode === 'speaking' ? 0.65 : 0.45) + k * 0.5) % 1;
      ctx.save();
      ctx.strokeStyle = primary;
      ctx.lineWidth = fine * 1.1;
      ctx.globalAlpha = (1 - p) * (0.28 + energy * 0.35);
      ctx.beginPath();
      ctx.arc(mid, mid, R * (1.02 + p * 0.52), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  const cy = Math.cos(turn);
  const sy = Math.sin(turn);
  const tilt = 0.38 + pose.ring * 0.78;
  const cx = Math.cos(tilt);
  const sx = Math.sin(tilt);
  const waveAmp = pose.wave * (0.35 + energy * 0.95);

  const projected: Array<[number, number, number]> = mesh.points.map(({ x, y, z }) => {
    const flat = Math.hypot(x, z) || 1;
    const out = 1 + pose.ring * (1.14 / flat - 1);
    const px = x * out;
    const pz = z * out;
    const py = y * (1 - pose.ring * 0.86);
    const k =
      1 + waveAmp * (Math.sin(t * 4.4 + py * 3.6) + Math.sin(px * 3.2 - t * 3.3 + pz)) * 0.5;
    const X = (px * cy + pz * sy) * k;
    const Z = (pz * cy - px * sy) * k;
    const Y = py * k;
    const y2 = Y * cx - Z * sx;
    const z2 = Y * sx + Z * cx;
    const persp = 3.4 / (3.4 - z2);
    return [mid + X * R * persp, mid + y2 * R * persp, z2];
  });

  // Arêtes triées en 3 couches de profondeur
  ctx.strokeStyle = primary;
  ctx.lineWidth = fine * 0.85;
  const bands: ReadonlyArray<[number, number, number]> = [
    [-9, -0.1, 0.14],
    [-0.1, 0.5, 0.34],
    [0.5, 9, 0.65],
  ];
  for (const [from, to, alpha] of bands) {
    ctx.globalAlpha = alpha * pose.light * (1 - pose.ring * 0.58);
    ctx.beginPath();
    for (const [i, j] of mesh.edges) {
      const a = projected[i]!;
      const b = projected[j]!;
      const z = (a[2] + b[2]) * 0.5;
      if (z >= from && z < to) {
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
      }
    }
    ctx.stroke();
  }

  // Nœuds lumineux
  for (const [x, y, z] of projected) {
    const depth = Math.max(0, Math.min(1, (z + 1.1) / 2.2));
    ctx.fillStyle = depth > 0.78 ? core : primary;
    ctx.globalAlpha = (0.24 + 0.76 * depth) * pose.light;
    ctx.beginPath();
    ctx.arc(x, y, fine * (0.75 + 1.65 * depth), 0, Math.PI * 2);
    ctx.fill();
  }

  // Noyau intérieur doux
  const inner = ctx.createRadialGradient(mid - R * 0.15, mid - R * 0.18, 0, mid, mid, R * 0.45);
  inner.addColorStop(0, core);
  inner.addColorStop(0.55, primary);
  inner.addColorStop(1, 'transparent');
  ctx.globalAlpha = (0.28 + energy * 0.25) * (1 - pose.ring * 0.45);
  ctx.fillStyle = inner;
  ctx.beginPath();
  ctx.arc(mid, mid, R * 0.45, 0, Math.PI * 2);
  ctx.fill();

  // Comète de travail en mode working
  if (mode === 'working' || mode === 'transcribing') {
    for (let n = 0; n < 14; n++) {
      const a = t * 2.8 - n * 0.08;
      const z = Math.sin(a) * 1.15;
      const x = Math.cos(a) * 1.15;
      const persp = 3.4 / (3.4 - z * cx);
      ctx.fillStyle = n < 4 ? core : primary;
      ctx.globalAlpha = (1 - n / 14) ** 2;
      ctx.beginPath();
      ctx.arc(mid + x * R * persp, mid - z * sx * R * persp, fine * (2.6 - n * 0.13), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Cercle net d'attention en attente de validation
  if (mode === 'waiting_approval') {
    ctx.strokeStyle = primary;
    ctx.globalAlpha = 0.82;
    ctx.lineWidth = fine * 2.2;
    ctx.beginPath();
    ctx.arc(mid, mid, size * 0.43, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawSparkStyle(
  ctx: CanvasRenderingContext2D,
  size: number,
  t: number,
  turn: number,
  pose: Pose,
  mode: PresenceMode,
  energy: number,
  primary: string,
  core: string,
) {
  const mid = size / 2;
  const R = size * 0.34 * (1 + pose.swell + energy * 0.12);
  const fine = Math.max(0.8, size / 200);

  // Halo lumineux
  const aura = ctx.createRadialGradient(mid, mid, 0, mid, mid, R * 1.45);
  aura.addColorStop(0, primary);
  aura.addColorStop(1, 'transparent');
  ctx.globalAlpha = 0.22 + energy * 0.16;
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(mid, mid, R * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Anneaux orbitaux fins autour de l'étincelle
  ctx.save();
  ctx.translate(mid, mid);
  for (let k = 0; k < 2; k++) {
    ctx.save();
    ctx.rotate(turn * (k === 0 ? 0.65 : -0.45) + (k * Math.PI) / 3);
    ctx.strokeStyle = primary;
    ctx.lineWidth = fine * 1.1;
    ctx.globalAlpha = (k === 0 ? 0.35 : 0.2) * pose.light;
    ctx.beginPath();
    ctx.ellipse(0, 0, R * 1.15, R * (0.34 + energy * 0.16), 0, 0, Math.PI * 2);
    ctx.stroke();
    // Satellite
    const satA = t * (k === 0 ? 2.2 : -1.7) + k * 2.1;
    ctx.fillStyle = core;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.arc(
      Math.cos(satA) * R * 1.15,
      Math.sin(satA) * R * (0.34 + energy * 0.16),
      fine * 2.1,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();
  }

  // Étoile à 4 branches multicouche réactive
  const layers = [
    { scale: 1.0, rot: turn * 0.2, alpha: 0.28, color: primary },
    { scale: 0.92 + energy * 0.08, rot: -turn * 0.1, alpha: 0.72, color: primary },
    { scale: 0.56 + energy * 0.1, rot: turn * 0.15, alpha: 0.95, color: core },
  ];
  for (const l of layers) {
    ctx.save();
    ctx.rotate(l.rot);
    const s = R * l.scale;
    const c = s * (0.14 + pose.wave * 0.18 + energy * 0.06);
    ctx.fillStyle = l.color;
    ctx.globalAlpha = l.alpha * pose.light;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.quadraticCurveTo(c, -c, s, 0);
    ctx.quadraticCurveTo(c, c, 0, s);
    ctx.quadraticCurveTo(-c, c, -s, 0);
    ctx.quadraticCurveTo(-c, -c, 0, -s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Cœur brillant
  ctx.fillStyle = core;
  ctx.globalAlpha = 0.95;
  ctx.beginPath();
  ctx.arc(0, 0, R * (0.12 + energy * 0.04), 0, Math.PI * 2);
  ctx.fill();

  if (mode === 'waiting_approval') {
    ctx.strokeStyle = primary;
    ctx.lineWidth = fine * 2;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.43, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawPrismStyle(
  ctx: CanvasRenderingContext2D,
  size: number,
  t: number,
  turn: number,
  pose: Pose,
  mode: PresenceMode,
  energy: number,
  primary: string,
  core: string,
) {
  const mid = size / 2;
  const R = size * 0.34 * (1 + pose.swell + energy * 0.1);
  const fine = Math.max(0.85, size / 195);

  const aura = ctx.createRadialGradient(mid, mid, 0, mid, mid, R * 1.4);
  aura.addColorStop(0, primary);
  aura.addColorStop(1, 'transparent');
  ctx.globalAlpha = 0.2 + energy * 0.16;
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(mid, mid, R * 1.4, 0, Math.PI * 2);
  ctx.fill();

  // Octaèdre 3D (6 sommets, 8 faces)
  const verts: Vec3[] = [
    { x: 0, y: -1.15, z: 0 },
    { x: 0, y: 1.15, z: 0 },
    { x: 0.92, y: 0, z: 0 },
    { x: -0.92, y: 0, z: 0 },
    { x: 0, y: 0, z: 0.92 },
    { x: 0, y: 0, z: -0.92 },
  ];
  const faces: Array<[number, number, number]> = [
    [0, 2, 4],
    [0, 4, 3],
    [0, 3, 5],
    [0, 5, 2],
    [1, 4, 2],
    [1, 3, 4],
    [1, 5, 3],
    [1, 2, 5],
  ];
  const tilt = 0.28 + Math.sin(t * 0.9) * 0.14;
  const cy = Math.cos(turn);
  const sy = Math.sin(turn);
  const cx = Math.cos(tilt);
  const sx = Math.sin(tilt);

  const proj = verts.map(({ x, y, z }) => {
    const k = 1 + pose.wave * Math.sin(t * 4 + y * 2) * (0.25 + energy * 0.6);
    const X = (x * cy + z * sy) * k;
    const Z = (z * cy - x * sy) * k;
    const Y = y * k;
    const y2 = Y * cx - Z * sx;
    const z2 = Y * sx + Z * cx;
    const p = 3.5 / (3.5 - z2);
    return { sx: mid + X * R * p, sy: mid + y2 * R * p, z: z2 };
  });

  const sortedFaces = faces
    .map((f) => ({
      f,
      z: (proj[f[0]]!.z + proj[f[1]]!.z + proj[f[2]]!.z) / 3,
    }))
    .sort((a, b) => a.z - b.z);

  for (const { f, z } of sortedFaces) {
    const a = proj[f[0]]!;
    const b = proj[f[1]]!;
    const c = proj[f[2]]!;
    const depth = Math.max(0, Math.min(1, (z + 0.9) / 1.8));
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.lineTo(c.sx, c.sy);
    ctx.closePath();
    ctx.fillStyle = depth > 0.62 ? core : primary;
    ctx.globalAlpha = (0.1 + depth * 0.28) * pose.light;
    ctx.fill();
    ctx.strokeStyle = depth > 0.68 ? core : primary;
    ctx.lineWidth = fine * (0.85 + depth * 0.7);
    ctx.globalAlpha = (0.35 + depth * 0.55) * pose.light;
    ctx.stroke();
  }

  // Noyau cristallin central
  ctx.fillStyle = core;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.arc(mid, mid, R * (0.14 + energy * 0.07), 0, Math.PI * 2);
  ctx.fill();

  if (mode === 'waiting_approval') {
    ctx.strokeStyle = primary;
    ctx.lineWidth = fine * 2;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(mid, mid, size * 0.43, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawHaloStyle(
  ctx: CanvasRenderingContext2D,
  size: number,
  t: number,
  turn: number,
  pose: Pose,
  mode: PresenceMode,
  energy: number,
  primary: string,
  core: string,
) {
  const mid = size / 2;
  const R = size * 0.34 * (1 + pose.swell + energy * 0.08);
  const fine = Math.max(0.9, size / 195);

  const aura = ctx.createRadialGradient(mid, mid, 0, mid, mid, R * 1.45);
  aura.addColorStop(0, primary);
  aura.addColorStop(1, 'transparent');
  ctx.globalAlpha = 0.22 + energy * 0.16;
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(mid, mid, R * 1.45, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(mid, mid);

  // Trois anneaux gyroscopiques à inclinaisons distinctes
  const rings = [
    { rot: -0.52 + turn * 0.45, rx: R * 1.06, ry: R * (0.4 + energy * 0.12), w: 2.1, a: 0.9, speed: 2.1 },
    { rot: 0.52 - turn * 0.35, rx: R * 1.02, ry: R * (0.42 + energy * 0.08), w: 1.4, a: 0.55, speed: -1.6 },
    { rot: turn * 0.8, rx: R * 0.72, ry: R * 0.72, w: 1.0, a: 0.32, speed: 3.1 },
  ];
  for (const r of rings) {
    ctx.save();
    ctx.rotate(r.rot);
    ctx.strokeStyle = primary;
    ctx.lineWidth = fine * r.w;
    ctx.globalAlpha = r.a * pose.light;
    ctx.beginPath();
    ctx.ellipse(0, 0, r.rx, r.ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Satellite orbital sur chaque anneau
    const ang = t * r.speed;
    ctx.fillStyle = core;
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.arc(Math.cos(ang) * r.rx, Math.sin(ang) * r.ry, fine * 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Réacteur central
  const coreR = R * (0.3 + energy * 0.07);
  const grad = ctx.createRadialGradient(-coreR * 0.25, -coreR * 0.25, 0, 0, 0, coreR);
  grad.addColorStop(0, core);
  grad.addColorStop(0.55, primary);
  grad.addColorStop(1, 'transparent');
  ctx.fillStyle = grad;
  ctx.globalAlpha = 0.96;
  ctx.beginPath();
  ctx.arc(0, 0, coreR, 0, Math.PI * 2);
  ctx.fill();

  if (mode === 'waiting_approval') {
    ctx.strokeStyle = primary;
    ctx.lineWidth = fine * 2;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.44, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
  ctx.globalAlpha = 1;
}

/**
 * Présence vivante J.A.R.V.I.S. de Lumy : rend son icône configurée (`orb`, `spark`, `prism`, `halo`)
 * en animation fluide 60 fps réactive à la voix, à la réflexion et aux outils en cours.
 */
export function LumyPresenceCore({
  style,
  status,
  voicePhase,
  audioLevel,
  name,
  size = 'hero',
  onClick,
  ariaLabel,
}: LumyPresenceCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mode = resolvePresenceMode(status, voicePhase);
  const stateRef = useRef({ style, mode, audioLevel });

  useEffect(() => {
    stateRef.current = { style, mode, audioLevel };
  }, [style, mode, audioLevel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let raf = 0;
    let last = performance.now();
    let t = 0;
    let turn = 0;
    const pose: Pose = { ...POSES[stateRef.current.mode] };

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const cur = stateRef.current;
      const target = POSES[cur.mode];
      const lerp = 1 - Math.exp(-dt * 5.2);
      pose.spin += (target.spin - pose.spin) * lerp;
      pose.swell += (target.swell - pose.swell) * lerp;
      pose.wave += (target.wave - pose.wave) * lerp;
      pose.ring += (target.ring - pose.ring) * lerp;
      pose.light += (target.light - pose.light) * lerp;

      t += dt;
      turn += dt * (pose.spin + (cur.mode === 'listening' ? cur.audioLevel * 0.8 : 0));

      const cssSize = canvas.clientWidth || (size === 'hero' ? 280 : 96);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.round(cssSize * dpr);
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px;
        canvas.height = px;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssSize, cssSize);

      const { primary, core } = readThemeColor(canvas, cur.mode);
      const synthSpeech =
        cur.mode === 'speaking'
          ? 0.38 + 0.55 * Math.abs(Math.sin(t * 3.8) * Math.cos(t * 2.1 + 0.7))
          : cur.mode === 'listening'
            ? Math.min(1, cur.audioLevel * 2.2)
            : cur.mode === 'working'
              ? 0.25 + 0.15 * Math.sin(t * 3.1)
              : 0.08 * Math.sin(t * 1.4);

      switch (cur.style) {
        case 'spark':
          drawSparkStyle(ctx, cssSize, t, turn, pose, cur.mode, synthSpeech, primary, core);
          break;
        case 'prism':
          drawPrismStyle(ctx, cssSize, t, turn, pose, cur.mode, synthSpeech, primary, core);
          break;
        case 'halo':
          drawHaloStyle(ctx, cssSize, t, turn, pose, cur.mode, synthSpeech, primary, core);
          break;
        case 'orb':
        default:
          drawOrbStyle(ctx, cssSize, t, turn, pose, cur.mode, synthSpeech, primary, core);
          break;
      }

      if (!reduced) raf = requestAnimationFrame(renderFrame);
    };

    raf = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  const boxCls =
    size === 'hero'
      ? 'size-64 sm:size-76 md:size-84'
      : 'size-22 sm:size-26';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel ?? `Parler avec ${name}`}
      data-testid="lumy-presence-core"
      data-style={style}
      data-mode={mode}
      className={`group relative grid shrink-0 place-items-center rounded-full text-accent transition-transform duration-300 hover:scale-[1.03] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-accent ${boxCls}`}
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-[3%] rounded-full border ${
          mode === 'waiting_approval' ? 'border-warn/25' : 'border-accent/10'
        }`}
      />
      {mode === 'working' && (
        <span
          aria-hidden
          className="lumy-spin pointer-events-none absolute inset-0 rounded-full border border-transparent border-t-accent/60 border-r-accent/25"
        />
      )}
      {(mode === 'listening' || mode === 'speaking') && (
        <span
          aria-hidden
          className="lumy-ping pointer-events-none absolute inset-[6%] rounded-full border border-accent/35"
        />
      )}
      {mode === 'waiting_approval' && (
        <span
          aria-hidden
          className="lumy-ping pointer-events-none absolute inset-[3%] rounded-full border border-warn/40"
        />
      )}
      <canvas
        ref={canvasRef}
        aria-hidden
        className="pointer-events-none relative size-full"
      />
    </button>
  );
}
