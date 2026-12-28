import type {
  LumyStageDiagramNode,
  LumyStagePresentation,
  LumyStageScene,
  LumyStageTone,
} from '@lumio/protocol';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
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

function fmtUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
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
  const currentStep = steps[activeStep];

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1 overflow-hidden bg-panel-2">
        {src ? (
          <iframe
            title="Projection animée Lumy"
            data-testid="lumy-stage-iframe"
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            src={src}
            className="block size-full border-0 bg-panel-2"
          />
        ) : (
          <div className="grid size-full place-items-center text-xs text-fg-2">
            Initialisation de l’animation…
          </div>
        )}
      </div>

      {steps.length > 0 && (
        <div className="flex items-center gap-3 border-t border-line bg-panel/90 px-4 py-2.5 backdrop-blur-md">
          <button
            type="button"
            aria-label="Étape précédente"
            disabled={activeStep <= 0}
            onClick={() => onStep(activeStep - 1)}
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-line text-fg-2 transition hover:border-line-strong hover:text-fg disabled:opacity-35"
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
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-line text-fg-2 transition hover:border-line-strong hover:text-fg disabled:opacity-35"
          >
            <IconChevron />
          </button>
        </div>
      )}
    </div>
  );
}

/** Disposition automatique circulaire/en grille des nœuds sans coordonnées. */
function layoutNodes(nodes: readonly LumyStageDiagramNode[]): Map<string, { x: number; y: number }> {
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

function DiagramSceneView({
  scene,
}: {
  scene: Extract<LumyStageScene, { kind: 'diagram' }>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(scene.activeNodeId ?? null);
  const positions = useMemo(() => layoutNodes(scene.nodes), [scene.nodes]);
  const selected = scene.nodes.find((n) => n.id === (selectedId ?? scene.activeNodeId));

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-panel-2 p-4">
      {scene.subtitle && <p className="mb-2 text-xs text-fg-2">{scene.subtitle}</p>}
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-line/70 bg-bg/60">
        <svg
          viewBox="0 0 1000 600"
          className="size-full"
          role="img"
          aria-label={scene.subtitle ?? 'Schéma holographique interactif'}
        >
          <defs>
            <radialGradient id="lumy-diag-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.12" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="1000" height="600" fill="url(#lumy-diag-glow)" />

          {/* Liens animés */}
          {scene.edges.map((edge, idx) => {
            const a = positions.get(edge.from);
            const b = positions.get(edge.to);
            if (!a || !b) return null;
            const x1 = a.x * 10;
            const y1 = a.y * 6;
            const x2 = b.x * 10;
            const y2 = b.y * 6;
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2 - 22;
            const d = `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`;
            const color = TONE_COLOR[edge.tone];
            return (
              <g key={`${edge.from}-${edge.to}-${idx}`}>
                <path
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeOpacity="0.28"
                  strokeWidth="2"
                />
                {edge.animated && (
                  <path
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeOpacity="0.85"
                    strokeWidth="2.5"
                    strokeDasharray="10 18"
                    className="lumy-flow"
                  />
                )}
                {edge.label && (
                  <text
                    x={mx}
                    y={my - 6}
                    textAnchor="middle"
                    fill="var(--color-fg-2)"
                    fontSize="12"
                    fontFamily="var(--font-sans)"
                  >
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nœuds */}
          {scene.nodes.map((node) => {
            const p = positions.get(node.id);
            if (!p) return null;
            const cx = p.x * 10;
            const cy = p.y * 6;
            const active = node.id === (selectedId ?? scene.activeNodeId) || node.status === 'active';
            const color = NODE_STATUS_COLOR[node.status];
            return (
              <g
                key={node.id}
                transform={`translate(${cx}, ${cy})`}
                onClick={() => setSelectedId(node.id)}
                className="cursor-pointer"
              >
                {active && (
                  <circle
                    r="42"
                    fill="none"
                    stroke={color}
                    strokeOpacity="0.35"
                    strokeWidth="2"
                    className="lumy-breathe"
                  />
                )}
                <rect
                  x="-74"
                  y="-28"
                  width="148"
                  height="56"
                  rx="14"
                  fill="var(--color-panel)"
                  stroke={active ? 'var(--accent)' : color}
                  strokeWidth={active ? '2.2' : '1.4'}
                />
                <circle cx="-56" cy="0" r="4.5" fill={color} />
                <text
                  x="-42"
                  y={node.sublabel ? '-3' : '4'}
                  fill="var(--color-fg)"
                  fontSize="13.5"
                  fontWeight="600"
                  fontFamily="var(--font-sans)"
                >
                  {node.label.slice(0, 18)}
                </text>
                {node.sublabel && (
                  <text
                    x="-42"
                    y="14"
                    fill="var(--color-fg-2)"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {node.sublabel.slice(0, 20)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      {selected && (
        <div className="mt-3 flex items-center justify-between rounded-xl border border-line bg-panel px-3.5 py-2 text-xs">
          <div>
            <span className="font-semibold text-fg">{selected.label}</span>
            {selected.sublabel && <span className="ml-2 text-fg-2">{selected.sublabel}</span>}
          </div>
          <span className="rounded-full border border-line px-2 py-0.5 font-mono text-[11px] text-fg-2">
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
}: {
  label: string;
  percent: number;
  valueText: string;
  tone?: LumyStageTone;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = 42;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);

  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-panel/80 p-4">
      <div className="relative grid size-28 place-items-center">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90">
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke="var(--color-panel-3)"
            strokeWidth="7"
          />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={TONE_COLOR[tone]}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            className="transition-all duration-700"
          />
        </svg>
        <span className="absolute font-mono text-base font-semibold text-fg tabular-nums">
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
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 3) {
        const norm = x / w;
        const env = Math.sin(norm * Math.PI);
        const y =
          h / 2 +
          env *
            (Math.sin(norm * 16 + t * 3.2) * (h * 0.24) +
              Math.sin(norm * 33 - t * 5.1) * (h * 0.1));
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      t += 0.025;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} aria-hidden className="h-14 w-full" />;
}

function TelemetrySceneView({
  scene,
}: {
  scene: Extract<LumyStageScene, { kind: 'telemetry' }>;
}) {
  const ramPct =
    scene.memUsedMb !== undefined && scene.memTotalMb
      ? Math.round((scene.memUsedMb / scene.memTotalMb) * 100)
      : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto bg-panel-2 p-5">
      {scene.subtitle && <p className="text-xs text-fg-2">{scene.subtitle}</p>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {scene.cpuPercent !== undefined && (
          <RadialGauge
            label="Charge CPU"
            percent={scene.cpuPercent}
            valueText={`${Math.round(scene.cpuPercent)} %`}
            tone={scene.cpuPercent > 85 ? 'danger' : scene.cpuPercent > 65 ? 'warn' : 'accent'}
          />
        )}
        {ramPct !== undefined && (
          <RadialGauge
            label={`Mémoire (${Math.round((scene.memUsedMb ?? 0) / 1024 * 10) / 10}/${Math.round((scene.memTotalMb ?? 0) / 1024 * 10) / 10} Go)`}
            percent={ramPct}
            valueText={`${ramPct} %`}
            tone={ramPct > 88 ? 'danger' : ramPct > 72 ? 'warn' : 'ok'}
          />
        )}
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-panel/80 p-4">
          <div className="space-y-1.5 text-xs">
            {scene.platform && (
              <div className="flex justify-between">
                <span className="text-fg-muted">Système</span>
                <span className="font-mono text-fg">{scene.platform}</span>
              </div>
            )}
            {scene.uptimeSec !== undefined && (
              <div className="flex justify-between">
                <span className="text-fg-muted">Uptime</span>
                <span className="font-mono text-fg">{fmtUptime(scene.uptimeSec)}</span>
              </div>
            )}
            {scene.activeSessions !== undefined && (
              <div className="flex justify-between">
                <span className="text-fg-muted">Sessions actives</span>
                <span className="font-mono text-accent">{scene.activeSessions}</span>
              </div>
            )}
            {scene.activeTasks !== undefined && (
              <div className="flex justify-between">
                <span className="text-fg-muted">Missions Lumy</span>
                <span className="font-mono text-ok">{scene.activeTasks}</span>
              </div>
            )}
          </div>
          <LiveOscilloscope />
        </div>
      </div>

      {scene.providers && scene.providers.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
            Moteurs IA
          </h3>
          <div className="flex flex-wrap gap-2">
            {scene.providers.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs text-fg"
              >
                <span
                  className={`size-2 rounded-full ${
                    p.status === 'ok' ? 'bg-ok' : p.status === 'not_found' ? 'bg-fg-muted' : 'bg-warn'
                  }`}
                />
                <span>{p.label}</span>
                <span className="font-mono text-[10px] text-fg-muted">{p.status}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {scene.metrics && scene.metrics.length > 0 && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {scene.metrics.map((m) => (
            <div key={m.id} className="rounded-xl border border-line bg-panel/80 px-3.5 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-fg-2">{m.label}</span>
                <span className={`font-mono text-sm font-semibold tabular-nums ${TONE_TEXT[m.tone]}`}>
                  {m.displayValue ?? `${m.value}${m.unit ? ` ${m.unit}` : ''}`}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MetricsSceneView({
  scene,
}: {
  scene: Extract<LumyStageScene, { kind: 'metrics' }>;
}) {
  const maxVal = Math.max(
    1,
    ...scene.items.map((i) => i.max ?? Math.abs(i.value)),
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-panel-2 p-5">
      {scene.subtitle && <p className="text-xs text-fg-2">{scene.subtitle}</p>}
      {scene.layout === 'radial' ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {scene.items.map((item) => {
            const pct = Math.round((item.value / (item.max ?? maxVal)) * 100);
            return (
              <RadialGauge
                key={item.id}
                label={item.label}
                percent={pct}
                valueText={item.displayValue ?? `${item.value}${item.unit ? ` ${item.unit}` : ''}`}
                tone={item.tone}
              />
            );
          })}
        </div>
      ) : (
        <div className="space-y-3">
          {scene.items.map((item) => {
            const pct = Math.max(2, Math.min(100, (item.value / (item.max ?? maxVal)) * 100));
            return (
              <div key={item.id} className="rounded-xl border border-line bg-panel/80 p-3.5">
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-fg">{item.label}</span>
                  <div className="flex items-baseline gap-2">
                    {item.trend && (
                      <span className="font-mono text-[11px] text-fg-muted">{item.trend}</span>
                    )}
                    <span
                      className={`font-mono text-sm font-semibold tabular-nums ${TONE_TEXT[item.tone]}`}
                    >
                      {item.displayValue ?? `${item.value}${item.unit ? ` ${item.unit}` : ''}`}
                    </span>
                  </div>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-panel-3">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{ width: `${pct}%`, backgroundColor: TONE_COLOR[item.tone] }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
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
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-panel-2 p-5">
      {scene.subtitle && <p className="text-xs text-fg-2">{scene.subtitle}</p>}
      <ol className="relative space-y-3 pl-6">
        <span
          aria-hidden
          className="absolute top-2 bottom-2 left-2.5 w-px bg-line-strong"
        />
        {scene.items.map((item, idx) => {
          const active = scene.activeIndex === idx || item.status === 'active';
          const dotCls =
            item.status === 'done'
              ? 'bg-ok border-ok'
              : item.status === 'error'
                ? 'bg-danger border-danger'
                : active
                  ? 'bg-accent border-accent lumy-breathe'
                  : 'bg-panel border-line-strong';
          return (
            <li key={item.id} className="relative">
              <span
                aria-hidden
                className={`absolute top-3.5 -left-[19px] size-3 rounded-full border-2 ${dotCls}`}
              />
              <button
                type="button"
                onClick={() => onStep(idx)}
                className={`w-full rounded-xl border p-3.5 text-left transition ${
                  active
                    ? 'border-accent/50 bg-panel shadow-[var(--shadow-card)]'
                    : 'border-line bg-panel/70 hover:border-line-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-fg">{item.title}</span>
                  {item.time && (
                    <span className="font-mono text-[11px] text-fg-muted">{item.time}</span>
                  )}
                </div>
                {item.detail && <p className="mt-1 text-xs leading-relaxed text-fg-2">{item.detail}</p>}
              </button>
            </li>
          );
        })}
      </ol>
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
  const currentStep = steps[activeStep];

  return (
    <div className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto bg-panel-2 p-6">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
        {scene.subtitle && <p className="text-xs text-fg-2">{scene.subtitle}</p>}
        <h2 className="font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
          {scene.headline}
        </h2>
        {scene.svg && (
          <div
            className="grid place-items-center overflow-hidden rounded-2xl border border-line bg-bg p-4"
            // SVG généré par Lumy rendu en image data URI pour éviter tout XSS
          >
            <img
              alt={scene.headline}
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(scene.svg)}`}
              className="max-h-64 w-auto max-w-full"
            />
          </div>
        )}
        {scene.body && (
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-fg-2">{scene.body}</p>
        )}
        {scene.callouts && scene.callouts.length > 0 && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {scene.callouts.map((c, i) => (
              <div
                key={`${c.label}-${i}`}
                className={`rounded-xl border px-3.5 py-2.5 ${TONE_BG[c.tone]}`}
              >
                <div className="text-[11px] font-medium opacity-80">{c.label}</div>
                <div className="mt-0.5 text-sm font-semibold text-fg">{c.value}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {steps.length > 0 && (
        <div className="mx-auto mt-6 flex w-full max-w-2xl items-center gap-3 rounded-xl border border-line bg-panel px-4 py-2.5">
          <button
            type="button"
            aria-label="Étape précédente"
            disabled={activeStep <= 0}
            onClick={() => onStep(activeStep - 1)}
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-line text-fg-2 transition hover:border-line-strong hover:text-fg disabled:opacity-35"
          >
            <span className="rotate-180">
              <IconChevron />
            </span>
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-fg">
              {activeStep + 1}/{steps.length} · {currentStep?.title}
            </div>
            {currentStep?.caption && (
              <p className="mt-0.5 text-xs text-fg-2">{currentStep.caption}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Étape suivante"
            disabled={activeStep >= steps.length - 1}
            onClick={() => onStep(activeStep + 1)}
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-line text-fg-2 transition hover:border-line-strong hover:text-fg disabled:opacity-35"
          >
            <IconChevron />
          </button>
        </div>
      )}
    </div>
  );
}

function CodeSceneView({
  scene,
}: {
  scene: Extract<LumyStageScene, { kind: 'code' }>;
}) {
  const lines = scene.code.split('\n');
  const highlighted = useMemo(() => new Set(scene.highlightLines ?? []), [scene.highlightLines]);
  const noteByLine = useMemo(() => {
    const map = new Map<number, string>();
    for (const a of scene.annotations ?? []) map.set(a.line, a.text);
    return map;
  }, [scene.annotations]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel-2">
      {(scene.filename || scene.subtitle) && (
        <div className="flex items-center justify-between border-b border-line bg-panel/70 px-4 py-2 text-xs">
          <span className="font-mono text-fg">{scene.filename ?? scene.language}</span>
          {scene.subtitle && <span className="text-fg-2">{scene.subtitle}</span>}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-6">
        {lines.map((line, i) => {
          const num = i + 1;
          const on = highlighted.has(num);
          const note = noteByLine.get(num);
          return (
            <div
              key={num}
              className={`flex items-start gap-3 rounded-md px-2 ${
                on ? 'bg-accent/14 text-fg' : 'text-fg-2'
              }`}
            >
              <span className="w-8 shrink-0 text-right text-fg-muted select-none tabular-nums">
                {num}
              </span>
              <span className="min-w-0 flex-1 whitespace-pre">{line || ' '}</span>
              {note && (
                <span className="shrink-0 rounded-md bg-accent/18 px-2 py-0.5 font-sans text-[11px] text-accent">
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
}: {
  stage: LumyStagePresentation;
  onClose: () => void;
  onStep: (step: number) => void;
  onSaveArtifact: () => Promise<void>;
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
      className="lumy-stage-in flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line-strong/80 bg-panel-2 shadow-[var(--shadow-canvas)]"
    >
      <header className="flex shrink-0 items-center gap-2.5 border-b border-line bg-panel/90 px-4 py-2.5 backdrop-blur-md">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent lumy-breathe" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{stage.title}</h2>
        <span className="hidden rounded-full border border-line bg-panel-2 px-2.5 py-0.5 text-[11px] text-fg-2 sm:inline">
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

      {stage.scene.kind === 'html' && <HtmlSceneView scene={stage.scene} onStep={onStep} />}
      {stage.scene.kind === 'diagram' && <DiagramSceneView scene={stage.scene} />}
      {stage.scene.kind === 'telemetry' && <TelemetrySceneView scene={stage.scene} />}
      {stage.scene.kind === 'metrics' && <MetricsSceneView scene={stage.scene} />}
      {stage.scene.kind === 'timeline' && <TimelineSceneView scene={stage.scene} onStep={onStep} />}
      {stage.scene.kind === 'spotlight' && (
        <SpotlightSceneView scene={stage.scene} onStep={onStep} />
      )}
      {stage.scene.kind === 'code' && <CodeSceneView scene={stage.scene} />}

      {stage.scene.caption && (
        <footer className="shrink-0 border-t border-line bg-panel/85 px-4 py-2 text-xs text-fg-2">
          {stage.scene.caption}
        </footer>
      )}
    </section>
  );
});
