import type {
  LumyStageAction,
  LumyStageDiagramNode,
  LumyStagePresentation,
  LumyStageScene,
  LumyStageTone,
} from '@lumio/protocol';
import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { htmlDocument } from '../chat/ArtifactBlock';
import { useRuntime } from '../chat/runtime';
import { IconCheck, IconChevron, IconClose, IconSparkles } from '../shell/icons';

const TONE_COLOR: Record<LumyStageTone, string> = {
  accent: 'var(--accent)',
  ok: 'var(--color-ok)',
  warn: 'var(--color-warn)',
  danger: 'var(--color-danger)',
};

const TONE_TEXT: Record<LumyStageTone, string> = {
  accent: 'text-accent',
  ok: 'text-ok',
  warn: 'text-warn',
  danger: 'text-danger',
};

const TONE_BG: Record<LumyStageTone, string> = {
  accent: 'bg-accent/15 border-accent/40 text-accent',
  ok: 'bg-ok/15 border-ok/40 text-ok',
  warn: 'bg-warn/15 border-warn/40 text-warn',
  danger: 'bg-danger/15 border-danger/40 text-danger',
};

const SCENE_LABEL: Record<LumyStageScene['kind'], string> = {
  html: 'Animation en direct',
  diagram: 'Schéma holographique',
  telemetry: 'Télémétrie HUD',
  metrics: 'Indicateurs',
  timeline: 'Séquence',
  spotlight: 'Explication visuelle',
  code: 'Code en direct',
};

const stagger = (i: number): CSSProperties =>
  ({ '--i': Math.min(Math.max(0, i), 16) }) as CSSProperties;

function fmtUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
}

/** Passe à vrai après la première frame pour déclencher les transitions d'entrée. */
function useMounted(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  return on;
}

/** Fond holographique commun : grille, vignette lumineuse et balayage discret. */
function StageBackdrop({ scan = true }: { scan?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="lumy-holo-vignette absolute inset-0" />
      <div className="lumy-holo-grid absolute inset-0 opacity-70" />
      {scan && <span className="lumy-scanline" />}
    </div>
  );
}

/** Barre de progression animée à l'entrée, avec reflet discret. */
function AnimatedBar({
  percent,
  tone,
  index = 0,
  className = 'h-2',
}: {
  percent: number;
  tone: LumyStageTone;
  index?: number;
  className?: string;
}) {
  const mounted = useMounted();
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className={`overflow-hidden rounded-full bg-panel-3/80 ${className}`}>
      <div
        className="relative h-full rounded-full transition-[width] duration-1000 ease-out"
        style={{
          width: `${mounted ? Math.max(clamped > 0 ? 2 : 0, clamped) : 0}%`,
          backgroundColor: TONE_COLOR[tone],
          transitionDelay: `${Math.min(index, 12) * 70}ms`,
          boxShadow: `0 0 12px color-mix(in srgb, ${TONE_COLOR[tone]} 45%, transparent)`,
        }}
      >
        <span
          aria-hidden
          className="absolute inset-0 rounded-full"
          style={{
            background:
              'linear-gradient(90deg, transparent 55%, color-mix(in srgb, var(--color-fg) 32%, transparent))',
          }}
        />
      </div>
    </div>
  );
}

/** Résout l'URL sandboxée d'une scène HTML (utilise previewPath du cœur sinon upload via artifact.put). */
function useStageHtmlSrc(html: string, previewPath?: string | null): string | null {
  const { client } = useRuntime();
  const directSrc = previewPath && client.httpBase ? `${client.httpBase}${previewPath}` : null;
  const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);

  useEffect(() => {
    if (directSrc) return;
    let off = false;
    const doc = htmlDocument(html, 'html');
    client
      .request({ type: 'artifact.put', html: doc })
      .then((r) => {
        if (!off && r.command === 'artifact.put' && client.httpBase) {
          setFallbackSrc(`${client.httpBase}${r.data.path}`);
        }
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [directSrc, html, client]);

  return directSrc ?? fallbackSrc;
}

/** Barre d'étapes commune aux scènes HTML et spotlight. */
function StepNavigator({
  activeStep,
  steps,
  onStep,
  flush = false,
}: {
  activeStep: number;
  steps: ReadonlyArray<{ title: string; caption?: string }>;
  onStep: (step: number) => void;
  flush?: boolean;
}) {
  const currentStep = steps[activeStep];
  return (
    <div
      className={`relative z-10 bg-panel/80 px-4 py-2.5 backdrop-blur-md ${
        flush ? 'border-t border-line/70' : 'rounded-2xl border border-line/70'
      }`}
    >
      <div className="mb-2 flex items-center gap-1.5">
        {steps.map((s, i) => (
          <span
            key={`step-${i}`}
            aria-hidden
            className={`h-1 rounded-full transition-all duration-500 ${
              i === activeStep
                ? 'w-6 bg-accent'
                : i < activeStep
                  ? 'w-2.5 bg-accent/45'
                  : 'w-2.5 bg-panel-3'
            }`}
          />
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Étape précédente"
          disabled={activeStep <= 0}
          onClick={() => onStep(activeStep - 1)}
          className="grid size-8 shrink-0 place-items-center rounded-lg border border-line text-fg-2 transition hover:border-accent/50 hover:text-fg disabled:opacity-35 max-md:size-10 pointer-coarse:size-10"
        >
          <span className="rotate-180">
            <IconChevron />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] font-semibold text-accent tabular-nums">
              {activeStep + 1}/{steps.length}
            </span>
            <span className="truncate text-xs font-semibold text-fg">{currentStep?.title}</span>
          </div>
          {currentStep?.caption && (
            <p className="mt-0.5 truncate text-xs text-fg-2">{currentStep.caption}</p>
          )}
        </div>
        <button
          type="button"
          aria-label="Étape suivante"
          disabled={activeStep >= steps.length - 1}
          onClick={() => onStep(activeStep + 1)}
          className="grid size-8 shrink-0 place-items-center rounded-lg border border-line text-fg-2 transition hover:border-accent/50 hover:text-fg disabled:opacity-35 max-md:size-10 pointer-coarse:size-10"
        >
          <IconChevron />
        </button>
      </div>
    </div>
  );
}

function HtmlSceneView({
  scene,
  onStep,
}: {
  scene: Extract<LumyStageScene, { kind: 'html' }>;
  onStep: (step: number) => void;
}) {
  const src = useStageHtmlSrc(scene.html, scene.previewPath);
  const steps = scene.steps ?? [];
  const activeStep = scene.activeStep ?? 0;
  const [loaded, setLoaded] = useState(false);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1 overflow-hidden bg-panel-2">
        {src ? (
          <>
            {!loaded && (
              <div className="absolute inset-0 z-10 grid place-items-center bg-panel-2">
                <div className="flex flex-col items-center gap-3 text-xs text-fg-2">
                  <span aria-hidden className="flex items-center gap-1">
                    <span className="thinking-dot size-1.5 rounded-full bg-accent" />
                    <span
                      className="thinking-dot size-1.5 rounded-full bg-accent"
                      style={{ animationDelay: '0.15s' }}
                    />
                    <span
                      className="thinking-dot size-1.5 rounded-full bg-accent"
                      style={{ animationDelay: '0.3s' }}
                    />
                  </span>
                  Initialisation de l’animation…
                </div>
              </div>
            )}
            <iframe
              title="Projection animée Lumy"
              data-testid="lumy-stage-iframe"
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              src={src}
              onLoad={() => setLoaded(true)}
              className={`block size-full border-0 bg-panel-2 transition-opacity duration-700 ${
                loaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </>
        ) : (
          <div className="grid size-full place-items-center text-xs text-fg-2">
            Initialisation de l’animation…
          </div>
        )}
      </div>
      {steps.length > 0 && (
        <StepNavigator flush activeStep={activeStep} steps={steps} onStep={onStep} />
      )}
    </div>
  );
}

/** Disposition automatique circulaire/en grille des nœuds sans coordonnées. */
function layoutNodes(
  nodes: readonly LumyStageDiagramNode[],
): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>();
  const n = nodes.length;
  nodes.forEach((node, i) => {
    if (node.x !== undefined && node.y !== undefined) {
      pos.set(node.id, { x: 10 + node.x * 0.8, y: 12 + node.y * 0.76 });
      return;
    }
    if (n === 1) {
      pos.set(node.id, { x: 50, y: 50 });
    } else if (n <= 6) {
      const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
      pos.set(node.id, {
        x: 50 + Math.cos(angle) * 32,
        y: 50 + Math.sin(angle) * 30,
      });
    } else {
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const col = i % cols;
      const row = Math.floor(i / cols);
      pos.set(node.id, {
        x: cols === 1 ? 50 : 14 + (col / (cols - 1)) * 72,
        y: rows === 1 ? 50 : 16 + (row / (rows - 1)) * 68,
      });
    }
  });
  return pos;
}

const NODE_STATUS_COLOR: Record<LumyStageDiagramNode['status'], string> = {
  active: 'var(--accent)',
  ok: 'var(--color-ok)',
  warn: 'var(--color-warn)',
  error: 'var(--color-danger)',
  idle: 'var(--color-line-strong)',
};

function curveBetween(
  a: { x: number; y: number },
  b: { x: number; y: number },
): { d: string; mx: number; my: number } {
  const x1 = a.x * 10;
  const y1 = a.y * 6;
  const x2 = b.x * 10;
  const y2 = b.y * 6;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  if (Math.abs(dy) >= Math.abs(dx)) {
    if (nx < 0) {
      nx = -nx;
      ny = -ny;
    }
  } else if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const bend = Math.min(70, len * 0.16) + 6;
  const mx = (x1 + x2) / 2 + nx * bend;
  const my = (y1 + y2) / 2 + ny * bend;
  return { d: `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`, mx, my };
}

function DiagramSceneView({ scene }: { scene: Extract<LumyStageScene, { kind: 'diagram' }> }) {
  const uid = useId().replace(/:/g, '');
  const [selectedId, setSelectedId] = useState<string | null>(scene.activeNodeId ?? null);
  const [lastActiveNodeId, setLastActiveNodeId] = useState<string | undefined>(scene.activeNodeId);
  if (scene.activeNodeId !== lastActiveNodeId) {
    setLastActiveNodeId(scene.activeNodeId);
    if (scene.activeNodeId) setSelectedId(scene.activeNodeId);
  }
  const positions = useMemo(() => layoutNodes(scene.nodes), [scene.nodes]);
  const currentId = selectedId ?? scene.activeNodeId;
  const selected = scene.nodes.find((n) => n.id === currentId);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-panel-2 p-4">
      <StageBackdrop />
      {scene.subtitle && <p className="relative z-10 mb-2 text-xs text-fg-2">{scene.subtitle}</p>}
      <div className="relative z-10 min-h-0 flex-1 overflow-hidden rounded-2xl border border-line/60 bg-bg/25">
        <svg
          viewBox="0 0 1000 600"
          className="size-full"
          role="img"
          aria-label={scene.subtitle ?? 'Schéma holographique interactif'}
        >
          <defs>
            <radialGradient id={`${uid}-glow`} cx="50%" cy="46%" r="55%">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.16" />
              <stop offset="55%" stopColor="var(--accent)" stopOpacity="0.05" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`${uid}-node`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="var(--color-panel-3)" stopOpacity="0.96" />
              <stop offset="100%" stopColor="var(--color-panel)" stopOpacity="0.96" />
            </linearGradient>
          </defs>
          <rect width="1000" height="600" fill={`url(#${uid}-glow)`} />

          {/* Liaisons animées */}
          {scene.edges.map((edge, idx) => {
            const a = positions.get(edge.from);
            const b = positions.get(edge.to);
            if (!a || !b) return null;
            const { d, mx, my } = curveBetween(a, b);
            const color = TONE_COLOR[edge.tone];
            return (
              <g
                key={`${edge.from}-${edge.to}-${idx}`}
                className="lumy-fade-soft"
                style={stagger(idx)}
              >
                <path
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeOpacity="0.1"
                  strokeWidth="6"
                  strokeLinecap="round"
                />
                <path d={d} fill="none" stroke={color} strokeOpacity="0.36" strokeWidth="1.4" />
                {edge.animated && (
                  <>
                    <path
                      d={d}
                      fill="none"
                      stroke={color}
                      strokeOpacity="0.9"
                      strokeWidth="2"
                      strokeDasharray="2 12"
                      strokeLinecap="round"
                      className="lumy-flow"
                    />
                    <circle
                      r="3.4"
                      fill={color}
                      style={{ filter: `drop-shadow(0 0 6px ${color})` }}
                    >
                      <animateMotion
                        dur={`${3 + (idx % 3) * 0.7}s`}
                        repeatCount="indefinite"
                        path={d}
                      />
                    </circle>
                  </>
                )}
                {edge.label && (
                  <text
                    x={mx}
                    y={my - 8}
                    textAnchor="middle"
                    fill="var(--color-fg-2)"
                    fontSize="12"
                    fontFamily="var(--font-sans)"
                    paintOrder="stroke"
                    stroke="var(--color-panel-2)"
                    strokeWidth="4"
                    strokeLinejoin="round"
                  >
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nœuds */}
          {scene.nodes.map((node, idx) => {
            const p = positions.get(node.id);
            if (!p) return null;
            const cx = p.x * 10;
            const cy = p.y * 6;
            const active = node.id === currentId;
            const color = NODE_STATUS_COLOR[node.status];
            const select = () => setSelectedId(node.id);
            return (
              <g
                key={node.id}
                transform={`translate(${cx}, ${cy})`}
                onClick={select}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    select();
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={`${node.label}${node.sublabel ? `, ${node.sublabel}` : ''}`}
                aria-pressed={active}
                className="lumy-fade-soft cursor-pointer outline-none"
                style={stagger(idx)}
              >
                {active && (
                  <>
                    <circle
                      r="56"
                      fill="none"
                      stroke={color}
                      strokeOpacity="0.2"
                      strokeWidth="1.6"
                      className="lumy-pulse"
                      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                    />
                    <circle
                      r="46"
                      fill="none"
                      stroke={color}
                      strokeOpacity="0.4"
                      strokeWidth="1"
                      strokeDasharray="3 7"
                      className="lumy-spin"
                      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                    />
                  </>
                )}
                <rect
                  x="-78"
                  y="-30"
                  width="156"
                  height="60"
                  rx="17"
                  fill={`url(#${uid}-node)`}
                  stroke={active ? 'var(--accent)' : color}
                  strokeOpacity={active ? 1 : 0.4}
                  strokeWidth={active ? 2 : 1.3}
                  style={
                    active
                      ? {
                          filter: `drop-shadow(0 0 12px color-mix(in srgb, ${color} 45%, transparent))`,
                        }
                      : undefined
                  }
                />
                <circle cx="-58" cy="0" r="5" fill={color} />
                {active && (
                  <circle
                    cx="-58"
                    cy="0"
                    r="5"
                    fill="none"
                    stroke={color}
                    strokeWidth="1.4"
                    className="lumy-ping"
                    style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                  />
                )}
                <text
                  x="-44"
                  y={node.sublabel ? '-3' : '4.5'}
                  fill="var(--color-fg)"
                  fontSize="13.5"
                  fontWeight="600"
                  fontFamily="var(--font-sans)"
                >
                  {node.label.slice(0, 16)}
                </text>
                {node.sublabel && (
                  <text
                    x="-44"
                    y="14"
                    fill="var(--color-fg-2)"
                    fontSize="10.5"
                    fontFamily="var(--font-mono)"
                  >
                    {node.sublabel.slice(0, 21)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      {selected && (
        <div
          key={selected.id}
          className="lumy-rise relative z-10 mt-3 flex items-center justify-between gap-3 rounded-2xl border border-line/80 bg-panel/80 px-4 py-2.5 text-xs backdrop-blur-md"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="grid size-7 shrink-0 place-items-center rounded-lg border"
              style={{
                borderColor: `color-mix(in srgb, ${NODE_STATUS_COLOR[selected.status]} 45%, transparent)`,
                background: `color-mix(in srgb, ${NODE_STATUS_COLOR[selected.status]} 14%, transparent)`,
              }}
            >
              <span
                className="size-2 rounded-full"
                style={{ background: NODE_STATUS_COLOR[selected.status] }}
              />
            </span>
            <div className="min-w-0">
              <span className="block truncate font-semibold text-fg">{selected.label}</span>
              {selected.sublabel && (
                <span className="block truncate text-fg-2">{selected.sublabel}</span>
              )}
            </div>
          </div>
          <span className="shrink-0 rounded-full border border-line px-2 py-0.5 font-mono text-[10px] text-fg-2">
            {selected.kind} · {selected.status}
          </span>
        </div>
      )}
    </div>
  );
}

function RadialGauge({
  label,
  percent,
  valueText,
  tone = 'accent',
  index = 0,
}: {
  label: string;
  percent: number;
  valueText: string;
  tone?: LumyStageTone;
  index?: number;
}) {
  const uid = useId().replace(/:/g, '');
  const mounted = useMounted();
  const clamped = Math.max(0, Math.min(100, percent));
  const r = 40;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - (mounted ? clamped : 0) / 100);
  const color = TONE_COLOR[tone];

  return (
    <div
      className="lumy-rise relative flex flex-col items-center gap-2.5 rounded-2xl border border-line/70 bg-panel/70 p-4 backdrop-blur-sm"
      style={stagger(index)}
    >
      <div className="relative grid size-28 place-items-center">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
          <defs>
            <linearGradient id={`${uid}-grad`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={color} stopOpacity="0.55" />
              <stop offset="100%" stopColor={color} />
            </linearGradient>
          </defs>
          <circle
            cx="50"
            cy="50"
            r="46.5"
            fill="none"
            stroke="var(--color-line-strong)"
            strokeOpacity="0.5"
            strokeWidth="1.2"
            strokeDasharray="1.1 5.3"
          />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke="var(--color-panel-3)"
            strokeWidth="6.5"
          />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={`url(#${uid}-grad)`}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            style={{
              transition: 'stroke-dashoffset 1.1s var(--ease-out)',
              transitionDelay: `${Math.min(index, 8) * 60}ms`,
              filter: `drop-shadow(0 0 5px color-mix(in srgb, ${color} 55%, transparent))`,
            }}
          />
        </svg>
        <span className="absolute font-mono text-[15px] font-semibold text-fg tabular-nums">
          {valueText}
        </span>
      </div>
      <span className="text-xs font-medium text-fg-2">{label}</span>
    </div>
  );
}

function LiveOscilloscope() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let t = 0;
    const draw = () => {
      const w = canvas.clientWidth || 320;
      const h = canvas.clientHeight || 56;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const accent = getComputedStyle(canvas).getPropertyValue('--accent').trim() || '#ffa94d';
      const wave = (phase: number, speed: number, amp: number) => {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 3) {
          const norm = x / w;
          const env = Math.sin(norm * Math.PI);
          const y =
            h / 2 +
            env *
              (Math.sin(norm * 16 + t * 3.2 * speed + phase) * (h * amp) +
                Math.sin(norm * 33 - t * 5.1 * speed) * (h * amp * 0.4));
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      // Onde secondaire discrète
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.24;
      wave(1.7, -0.7, 0.14);
      ctx.stroke();
      // Onde principale lumineuse
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.7;
      ctx.globalAlpha = 0.85;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 8;
      wave(0, 1, 0.24);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
      t += 0.025;
      if (!reduced) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} aria-hidden className="h-14 w-full" />;
}

function CpuSparkline({ points }: { points: readonly number[] }) {
  const width = 100;
  const height = 32;
  const count = Math.max(1, points.length);
  const coords = points.map((value, i) => {
    const x = points.length <= 1 ? width / 2 : (i / (points.length - 1)) * width;
    const clamped = Math.max(0, Math.min(100, value));
    const y = height - 2 - (clamped / 100) * (height - 4);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const last = coords.at(-1)?.split(',');
  return (
    <div className="overflow-hidden rounded-xl border border-line/60 bg-bg/50">
      <svg
        role="img"
        aria-label="Historique du CPU"
        data-testid="lumy-stage-cpu-sparkline"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-14 w-full"
      >
        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          points={coords.join(' ')}
        />
        {last && (
          <circle
            cx={last[0]}
            cy={last[1]}
            r="1.6"
            fill="var(--accent)"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <title>{`${count} point${count > 1 ? 's' : ''} d’historique CPU`}</title>
      </svg>
    </div>
  );
}

function TelemetrySceneView({
  scene,
  stageId,
  live,
}: {
  scene: Extract<LumyStageScene, { kind: 'telemetry' }>;
  stageId: string;
  live: boolean;
}) {
  const [cpuHistory, setCpuHistory] = useState<number[]>(
    scene.cpuPercent !== undefined ? [scene.cpuPercent] : [],
  );
  const [historyStage, setHistoryStage] = useState(stageId);
  const [lastScene, setLastScene] = useState(scene);

  if (stageId !== historyStage) {
    setHistoryStage(stageId);
    setLastScene(scene);
    setCpuHistory(scene.cpuPercent !== undefined ? [scene.cpuPercent] : []);
  } else if (scene !== lastScene) {
    setLastScene(scene);
    const cpu = scene.cpuPercent;
    if (cpu !== undefined) setCpuHistory((h) => [...h, cpu].slice(-60));
  }

  const ramPct =
    scene.memUsedMb !== undefined && scene.memTotalMb
      ? Math.round((scene.memUsedMb / scene.memTotalMb) * 100)
      : undefined;
  const rows = [
    ...(scene.platform
      ? [{ id: 'platform', label: 'Système', value: scene.platform, tone: 'text-fg' }]
      : []),
    ...(scene.uptimeSec !== undefined
      ? [{ id: 'uptime', label: 'Uptime', value: fmtUptime(scene.uptimeSec), tone: 'text-fg' }]
      : []),
    ...(scene.activeSessions !== undefined
      ? [
          {
            id: 'sessions',
            label: 'Sessions actives',
            value: String(scene.activeSessions),
            tone: 'text-accent',
          },
        ]
      : []),
    ...(scene.activeTasks !== undefined
      ? [
          {
            id: 'tasks',
            label: 'Missions Lumy',
            value: String(scene.activeTasks),
            tone: 'text-ok',
          },
        ]
      : []),
  ];

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-panel-2">
      <StageBackdrop />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
        {scene.subtitle && <p className="text-xs text-fg-2">{scene.subtitle}</p>}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {scene.cpuPercent !== undefined && (
            <RadialGauge
              index={0}
              label="Charge CPU"
              percent={scene.cpuPercent}
              valueText={`${Math.round(scene.cpuPercent)} %`}
              tone={scene.cpuPercent > 85 ? 'danger' : scene.cpuPercent > 65 ? 'warn' : 'accent'}
            />
          )}
          {ramPct !== undefined && (
            <RadialGauge
              index={1}
              label={`Mémoire (${Math.round(((scene.memUsedMb ?? 0) / 1024) * 10) / 10}/${Math.round(((scene.memTotalMb ?? 0) / 1024) * 10) / 10} Go)`}
              percent={ramPct}
              valueText={`${ramPct} %`}
              tone={ramPct > 88 ? 'danger' : ramPct > 72 ? 'warn' : 'ok'}
            />
          )}
          <div
            className="lumy-rise flex flex-col justify-between gap-3 rounded-2xl border border-line/70 bg-panel/70 p-4 backdrop-blur-sm"
            style={stagger(2)}
          >
            <div className="space-y-2 text-xs">
              {rows.map((r, i) => (
                <div
                  key={r.id}
                  className="lumy-fade-soft flex items-center justify-between gap-2"
                  style={stagger(i)}
                >
                  <span className="text-fg-muted">{r.label}</span>
                  <span className={`truncate font-mono ${r.tone}`}>{r.value}</span>
                </div>
              ))}
            </div>
            {live ? (
              <CpuSparkline points={cpuHistory} />
            ) : (
              <div className="overflow-hidden rounded-xl border border-line/60 bg-bg/50">
                <LiveOscilloscope />
              </div>
            )}
          </div>
        </div>

        {scene.providers && scene.providers.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-[10px] font-semibold tracking-[0.18em] text-fg-muted uppercase">
              Moteurs IA
            </h3>
            <div className="flex flex-wrap gap-2">
              {scene.providers.map((p, i) => {
                const ok = p.status === 'ok';
                const dot =
                  p.status === 'ok'
                    ? 'bg-ok'
                    : p.status === 'not_found'
                      ? 'bg-fg-muted'
                      : 'bg-warn';
                return (
                  <span
                    key={p.id}
                    className="lumy-rise inline-flex items-center gap-2 rounded-full border border-line/80 bg-panel/75 px-3 py-1.5 text-xs text-fg backdrop-blur-sm"
                    style={stagger(i)}
                  >
                    <span
                      className={`size-2 rounded-full ${dot}`}
                      style={ok ? { boxShadow: '0 0 8px var(--color-ok)' } : undefined}
                    />
                    <span>{p.label}</span>
                    <span className="font-mono text-[10px] text-fg-muted">{p.status}</span>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {scene.metrics && scene.metrics.length > 0 && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {scene.metrics.map((m, i) => (
              <div
                key={m.id}
                className="lumy-rise relative overflow-hidden rounded-xl border border-line/70 bg-panel/70 px-3.5 py-2.5 backdrop-blur-sm"
                style={stagger(i)}
              >
                <span
                  aria-hidden
                  className="absolute inset-y-0 left-0 w-0.5"
                  style={{ background: TONE_COLOR[m.tone] }}
                />
                <div className="flex items-baseline justify-between gap-2 pl-1.5">
                  <span className="text-xs text-fg-2">{m.label}</span>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums ${TONE_TEXT[m.tone]}`}
                  >
                    {m.displayValue ?? `${m.value}${m.unit ? ` ${m.unit}` : ''}`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function MetricsSceneView({ scene }: { scene: Extract<LumyStageScene, { kind: 'metrics' }> }) {
  const maxVal = Math.max(1, ...scene.items.map((i) => i.max ?? Math.abs(i.value)));
  const pctOf = (item: (typeof scene.items)[number]) =>
    Math.max(0, Math.min(100, (item.value / (item.max ?? maxVal)) * 100));

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-panel-2">
      <StageBackdrop />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        {scene.subtitle && <p className="text-xs text-fg-2">{scene.subtitle}</p>}
        {scene.layout === 'radial' ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {scene.items.map((item, i) => (
              <RadialGauge
                key={item.id}
                index={i}
                label={item.label}
                percent={pctOf(item)}
                valueText={item.displayValue ?? `${item.value}${item.unit ? ` ${item.unit}` : ''}`}
                tone={item.tone}
              />
            ))}
          </div>
        ) : scene.layout === 'grid' ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {scene.items.map((item, i) => (
              <div
                key={item.id}
                className="lumy-rise relative overflow-hidden rounded-2xl border border-line/70 bg-panel/70 p-3.5 backdrop-blur-sm"
                style={stagger(i)}
              >
                <span
                  aria-hidden
                  className="absolute inset-x-0 top-0 h-px opacity-70"
                  style={{ background: TONE_COLOR[item.tone] }}
                />
                <div className="text-xs text-fg-2">{item.label}</div>
                <div
                  className={`mt-1 font-mono text-lg font-semibold tabular-nums ${TONE_TEXT[item.tone]}`}
                >
                  {item.displayValue ?? `${item.value}${item.unit ? ` ${item.unit}` : ''}`}
                </div>
                {item.trend && (
                  <div className="mt-0.5 font-mono text-[10px] text-fg-muted">{item.trend}</div>
                )}
                <AnimatedBar
                  percent={pctOf(item)}
                  tone={item.tone}
                  index={i}
                  className="mt-2.5 h-1.5"
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {scene.items.map((item, i) => (
              <div
                key={item.id}
                className="lumy-rise rounded-2xl border border-line/70 bg-panel/70 p-3.5 backdrop-blur-sm"
                style={stagger(i)}
              >
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-fg">{item.label}</span>
                  <div className="flex items-baseline gap-2">
                    {item.trend && (
                      <span className="rounded-md border border-line/70 bg-panel-2/60 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                        {item.trend}
                      </span>
                    )}
                    <span
                      className={`font-mono text-sm font-semibold tabular-nums ${TONE_TEXT[item.tone]}`}
                    >
                      {item.displayValue ?? `${item.value}${item.unit ? ` ${item.unit}` : ''}`}
                    </span>
                  </div>
                </div>
                <AnimatedBar percent={pctOf(item)} tone={item.tone} index={i} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function TimelineSceneView({
  scene,
  onStep,
}: {
  scene: Extract<LumyStageScene, { kind: 'timeline' }>;
  onStep: (idx: number) => void;
}) {
  const activeHint = scene.activeIndex ?? scene.items.findIndex((item) => item.status === 'active');
  const activeIdx = activeHint >= 0 ? activeHint : 0;
  const progress = ((Math.min(activeIdx, scene.items.length - 1) + 0.5) / scene.items.length) * 100;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-panel-2">
      <StageBackdrop />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
        {scene.subtitle && <p className="text-xs text-fg-2">{scene.subtitle}</p>}
        <ol className="relative space-y-3 pl-7">
          <span aria-hidden className="absolute top-2 bottom-2 left-3 w-px bg-line-strong/70">
            <span
              className="absolute inset-x-0 top-0 block w-px bg-gradient-to-b from-accent to-accent/25 transition-all duration-700 ease-out"
              style={{ height: `${progress}%` }}
            />
          </span>
          {scene.items.map((item, idx) => {
            const active = scene.activeIndex === idx || item.status === 'active';
            const dotCls =
              item.status === 'done'
                ? 'bg-ok border-ok'
                : item.status === 'error'
                  ? 'bg-danger border-danger'
                  : active
                    ? 'bg-accent border-accent'
                    : 'bg-panel border-line-strong';
            return (
              <li key={item.id} className="lumy-rise relative" style={stagger(idx)}>
                <span
                  aria-hidden
                  className={`absolute top-3.5 -left-[21px] z-10 size-3 rounded-full border-2 ${dotCls}`}
                />
                {active && (
                  <span
                    aria-hidden
                    className="lumy-ping absolute top-3.5 -left-[21px] z-0 size-3 rounded-full border-2 border-accent"
                  />
                )}
                <button
                  type="button"
                  onClick={() => onStep(idx)}
                  className={`relative w-full overflow-hidden rounded-2xl border p-3.5 text-left transition ${
                    active
                      ? 'border-accent/50 bg-panel shadow-[var(--shadow-card)]'
                      : 'border-line/70 bg-panel/65 hover:border-line-strong hover:bg-panel/85'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden
                      className="lumy-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-accent/10 to-transparent"
                    />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-fg">{item.title}</span>
                    {item.time && (
                      <span className="rounded-md border border-line/60 bg-panel-2/50 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                        {item.time}
                      </span>
                    )}
                  </div>
                  {item.detail && (
                    <p className="mt-1 text-xs leading-relaxed text-fg-2">{item.detail}</p>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

function SpotlightSceneView({
  scene,
  onStep,
}: {
  scene: Extract<LumyStageScene, { kind: 'spotlight' }>;
  onStep: (step: number) => void;
}) {
  const steps = scene.steps ?? [];
  const activeStep = scene.activeStep ?? 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-panel-2">
      <StageBackdrop />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col justify-between overflow-y-auto p-6">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
          {scene.subtitle && (
            <p className="lumy-rise text-xs text-fg-2" style={stagger(0)}>
              {scene.subtitle}
            </p>
          )}
          <h2
            className="lumy-rise bg-gradient-to-b from-fg via-fg to-fg/65 bg-clip-text font-display text-2xl font-semibold tracking-tight text-transparent sm:text-3xl"
            style={stagger(1)}
          >
            {scene.headline}
          </h2>
          {scene.svg && (
            <div
              className="lumy-rise relative grid place-items-center overflow-hidden rounded-2xl border border-line/70 bg-bg/60 p-4 backdrop-blur-sm"
              style={stagger(2)}
            >
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse at 50% 40%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 65%)',
                }}
              />
              <img
                alt={scene.headline}
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(scene.svg)}`}
                className="relative max-h-64 w-auto max-w-full drop-shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
              />
            </div>
          )}
          {scene.body && (
            <p
              className="lumy-rise text-sm leading-relaxed whitespace-pre-wrap text-fg-2"
              style={stagger(3)}
            >
              {scene.body}
            </p>
          )}
          {scene.callouts && scene.callouts.length > 0 && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {scene.callouts.map((c, i) => (
                <div
                  key={`callout-${i}`}
                  className={`lumy-rise rounded-xl border px-3.5 py-2.5 transition-transform duration-300 hover:-translate-y-0.5 ${TONE_BG[c.tone]}`}
                  style={stagger(4 + i)}
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-medium opacity-85">
                    <span aria-hidden className="size-1.5 rounded-full bg-current" />
                    {c.label}
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-fg">{c.value}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {steps.length > 0 && (
          <div className="mx-auto mt-6 w-full max-w-2xl">
            <StepNavigator activeStep={activeStep} steps={steps} onStep={onStep} />
          </div>
        )}
      </div>
    </div>
  );
}

function CodeSceneView({ scene }: { scene: Extract<LumyStageScene, { kind: 'code' }> }) {
  const lines = scene.code.split('\n');
  const highlighted = useMemo(() => new Set(scene.highlightLines ?? []), [scene.highlightLines]);
  const noteByLine = useMemo(() => {
    const map = new Map<number, string>();
    for (const a of scene.annotations ?? []) map.set(a.line, a.text);
    return map;
  }, [scene.annotations]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-panel-2">
      <div className="relative z-10 flex items-center justify-between gap-3 border-b border-line/70 bg-panel/70 px-4 py-2 text-xs backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="flex shrink-0 items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-danger/70" />
            <span className="size-2.5 rounded-full bg-warn/70" />
            <span className="size-2.5 rounded-full bg-ok/70" />
          </span>
          <span className="truncate font-mono text-fg">{scene.filename ?? scene.language}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {scene.subtitle && <span className="hidden text-fg-2 sm:inline">{scene.subtitle}</span>}
          <span className="rounded-md border border-line/70 bg-panel-2/60 px-1.5 py-0.5 font-mono text-[10px] text-fg-2">
            {scene.language}
          </span>
        </div>
      </div>
      <div className="relative z-10 min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-6">
        {lines.map((line, i) => {
          const num = i + 1;
          const on = highlighted.has(num);
          const note = noteByLine.get(num);
          return (
            <div
              key={num}
              className={`relative flex items-start gap-3 rounded-md px-2 transition-colors ${
                on ? 'bg-accent/12 text-fg' : 'text-fg-2 hover:bg-panel/50'
              } ${i < 32 ? 'lumy-fade-soft' : ''}`}
              style={i < 32 ? stagger(i) : undefined}
            >
              {on && (
                <span
                  aria-hidden
                  className="absolute inset-y-0.5 left-0 w-0.5 rounded-full bg-accent"
                />
              )}
              <span
                className={`w-8 shrink-0 text-right select-none tabular-nums ${
                  on ? 'text-accent' : 'text-fg-muted'
                }`}
              >
                {num}
              </span>
              <span className="min-w-0 flex-1 whitespace-pre">{line || ' '}</span>
              {note && (
                <span className="shrink-0 rounded-md border border-accent/30 bg-accent/15 px-2 py-0.5 font-sans text-[11px] text-accent">
                  {note}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Scène holographique en direct de Lumy : affiche les animations Canvas/HTML, schémas,
 * télémétrie HUD, métriques, timelines, spotlights et code projetés en temps réel par Lumy.
 */
export const LumyStage = memo(function LumyStage({
  stage,
  onClose,
  onStep,
  onSaveArtifact,
  onAction,
}: {
  stage: LumyStagePresentation;
  onClose: () => void;
  onStep: (step: number) => void;
  onSaveArtifact: () => Promise<void>;
  onAction?: (action: LumyStageAction) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    setSaving(true);
    onSaveArtifact()
      .then(() => {
        setSaved(true);
        setTimeout(() => setSaved(false), 2200);
      })
      .finally(() => setSaving(false));
  };

  return (
    <section
      aria-label={`Projection en direct : ${stage.title}`}
      data-testid="lumy-stage"
      data-kind={stage.scene.kind}
      className="lumy-stage-in relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line-strong/80 bg-panel-2 shadow-[var(--shadow-canvas)]"
    >
      <header className="relative z-20 flex shrink-0 items-center gap-2.5 border-b border-line/70 bg-panel/85 px-4 py-2.5 backdrop-blur-xl">
        <span aria-hidden className="relative flex size-2.5 shrink-0">
          <span className="lumy-ping absolute inline-flex size-full rounded-full bg-accent opacity-60" />
          <span className="relative inline-flex size-2.5 rounded-full bg-accent" />
        </span>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{stage.title}</h2>
        {stage.live && (
          <span
            data-testid="lumy-stage-live"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-ok/40 bg-ok/12 px-2 py-0.5 text-[11px] font-medium text-ok"
          >
            <span aria-hidden className="size-1.5 rounded-full bg-ok motion-safe:animate-pulse" />
            En direct
          </span>
        )}
        <span className="hidden rounded-full border border-line/80 bg-panel-2/70 px-2.5 py-0.5 text-[11px] text-fg-2 sm:inline">
          {SCENE_LABEL[stage.scene.kind]}
        </span>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          aria-label="Sauvegarder en artéfact"
          title="Sauvegarder dans l’onglet Artéfacts"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-medium text-fg-2 transition hover:border-line-strong hover:bg-panel-3 hover:text-fg disabled:opacity-50"
        >
          {saved ? <IconCheck /> : <IconSparkles />}
          <span className="max-sm:hidden">{saved ? 'Enregistré' : 'Artéfact'}</span>
        </button>
        <button
          type="button"
          aria-label="Fermer la projection"
          title="Fermer la projection (Échap)"
          data-testid="lumy-stage-close"
          onClick={onClose}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg"
        >
          <IconClose />
        </button>
      </header>

      {stage.scene.kind === 'html' && (
        <HtmlSceneView key={stage.id} scene={stage.scene} onStep={onStep} />
      )}
      {stage.scene.kind === 'diagram' && (
        <DiagramSceneView key={stage.id} scene={stage.scene} />
      )}
      {stage.scene.kind === 'telemetry' && (
        <TelemetrySceneView
          key={stage.id}
          stageId={stage.id}
          live={stage.live !== null}
          scene={stage.scene}
        />
      )}
      {stage.scene.kind === 'metrics' && (
        <MetricsSceneView key={stage.id} scene={stage.scene} />
      )}
      {stage.scene.kind === 'timeline' && (
        <TimelineSceneView key={stage.id} scene={stage.scene} onStep={onStep} />
      )}
      {stage.scene.kind === 'spotlight' && (
        <SpotlightSceneView key={stage.id} scene={stage.scene} onStep={onStep} />
      )}
      {stage.scene.kind === 'code' && <CodeSceneView key={stage.id} scene={stage.scene} />}

      {stage.actions.length > 0 && onAction && (
        <div
          data-testid="lumy-stage-actions"
          className="relative z-20 flex shrink-0 flex-wrap items-center gap-2 border-t border-line/70 bg-panel/85 px-4 py-2 backdrop-blur-md"
        >
          {stage.actions.map((action, i) => (
            <button
              key={`${action.type}-${i}`}
              type="button"
              title={action.type === 'message' ? action.text : undefined}
              onClick={() => onAction(action)}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line-strong bg-panel-3/70 px-3 py-1 text-xs font-medium text-fg-2 transition hover:border-accent/50 hover:bg-accent/12 hover:text-fg [&_svg]:size-3.5 [&_svg]:shrink-0"
            >
              {action.type === 'message' ? <IconSparkles /> : <IconChevron />}
              <span className="truncate">{action.label}</span>
            </button>
          ))}
        </div>
      )}

      {stage.scene.caption && (
        <footer className="relative z-20 shrink-0 border-t border-line/70 bg-panel/85 px-4 py-2 text-xs text-fg-2 backdrop-blur-md">
          {stage.scene.caption}
        </footer>
      )}
    </section>
  );
});
