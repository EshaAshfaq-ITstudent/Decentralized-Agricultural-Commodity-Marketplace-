import { useEffect, useRef } from "react";

type Point = {
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  radius: number;
  phase: number;
  speed: number;
  drift: number;
  hub: boolean;
};

type Link = { a: number; b: number; phase: number; speed: number; width: number };

const palette = {
  dark: {
    line: "125, 245, 181",
    node: "190, 255, 140",
    hub: "125, 245, 181",
    pulse: "247, 181, 102",
    lineAlpha: 0.18,
    nodeAlpha: 0.78,
    hubAlpha: 0.55,
    pulseAlpha: 0.9,
  },
  light: {
    line: "36, 61, 48",
    node: "36, 61, 48",
    hub: "54, 106, 82",
    pulse: "182, 138, 73",
    lineAlpha: 0.12,
    nodeAlpha: 0.36,
    hubAlpha: 0.28,
    pulseAlpha: 0.6,
  },
};

/**
 * Ambient animated ledger network: slowly drifting nodes, chain links and travelling
 * settlement pulses. Fixed behind the page, dark-theme aware and paused for reduced motion.
 */
export function ChainBackdrop({ variant = "workspace" }: { variant?: "workspace" | "landing" }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let width = 1;
    let height = 1;
    let frame = 0;
    let running = false;
    let points: Point[] = [];
    let links: Link[] = [];

    const buildNetwork = () => {
      const area = width * height;
      const count = Math.max(24, Math.min(64, Math.round(area / 36000)));
      points = Array.from({ length: count }, (_, index) => {
        const baseX = Math.random() * width;
        const baseY = Math.random() * height;
        const hub = index % 7 === 0;
        return {
          baseX,
          baseY,
          x: baseX,
          y: baseY,
          radius: hub ? 2.8 + Math.random() * 1.2 : 1.1 + Math.random() * 1.4,
          phase: Math.random() * Math.PI * 2,
          speed: 0.25 + Math.random() * 0.55,
          drift: (hub ? 26 : 16) + Math.random() * 16,
          hub,
        };
      });
      const seen = new Set<string>();
      links = [];
      points.forEach((point, a) => {
        const nearest = points
          .map((other, b) => ({ b, distance: Math.hypot(point.baseX - other.baseX, point.baseY - other.baseY) }))
          .filter(({ b }) => b !== a && Math.hypot(point.baseX - points[b].baseX, point.baseY - points[b].baseY) < Math.max(width, height) * 0.42)
          .sort((left, right) => left.distance - right.distance)
          .slice(0, point.hub ? 3 : 2);
        nearest.forEach(({ b }) => {
          const key = a < b ? `${a}-${b}` : `${b}-${a}`;
          if (seen.has(key)) return;
          seen.add(key);
          links.push({
            a,
            b,
            phase: Math.random() * Math.PI * 2,
            speed: 0.09 + Math.random() * 0.1,
            width: point.hub ? 1.15 : 0.75,
          });
        });
      });
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width || innerWidth);
      height = Math.max(1, rect.height || innerHeight);
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      buildNetwork();
    };

    const draw = (time: number) => {
      const seconds = time / 1000;
      const dark = document.documentElement.dataset.theme !== "light";
      const colors = dark ? palette.dark : palette.light;

      context.clearRect(0, 0, width, height);

      points.forEach((point, index) => {
        point.x = point.baseX + Math.sin(seconds * point.speed + point.phase) * point.drift;
        point.y = point.baseY + Math.cos(seconds * point.speed * 0.78 + point.phase * 1.3) * point.drift * 0.72;
        points[index] = point;
      });

      // Chain links with a soft breathing opacity.
      links.forEach((link) => {
        const a = points[link.a];
        const b = points[link.b];
        if (!a || !b) return;
        const breath = 0.55 + 0.45 * Math.sin(seconds * 0.5 + link.phase);
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.strokeStyle = `rgba(${colors.line}, ${colors.lineAlpha * breath})`;
        context.lineWidth = link.width;
        context.stroke();

        const t = (seconds * link.speed + link.phase / 6.283) % 1;
        const pulseX = a.x + (b.x - a.x) * t;
        const pulseY = a.y + (b.y - a.y) * t;
        context.beginPath();
        context.arc(pulseX, pulseY, 3.4, 0, Math.PI * 2);
        context.fillStyle = `rgba(${colors.pulse}, ${colors.pulseAlpha * 0.14})`;
        context.fill();
        context.beginPath();
        context.arc(pulseX, pulseY, 1.25, 0, Math.PI * 2);
        context.fillStyle = `rgba(${colors.pulse}, ${colors.pulseAlpha})`;
        context.fill();
      });

      // Nodes and hub diamonds.
      points.forEach((point) => {
        const glow = point.hub ? colors.hubAlpha : colors.nodeAlpha;
        if (point.hub) {
          context.beginPath();
          context.arc(point.x, point.y, point.radius * 4.5, 0, Math.PI * 2);
          context.fillStyle = `rgba(${colors.hub}, ${glow * 0.09})`;
          context.fill();
        }
        context.beginPath();
        context.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
        context.fillStyle = `rgba(${colors.node}, ${glow})`;
        context.fill();

        if (point.hub) {
          context.save();
          context.translate(point.x, point.y);
          context.rotate(seconds * 0.35 + point.phase);
          context.strokeStyle = `rgba(${colors.hub}, ${glow * 0.55})`;
          context.lineWidth = 1;
          context.strokeRect(-point.radius * 2.6, -point.radius * 2.6, point.radius * 5.2, point.radius * 5.2);
          context.restore();
        }
      });
    };

    const loop = (time: number) => {
      draw(time);
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      if (running || reduced.matches || document.hidden) return;
      running = true;
      frame = requestAnimationFrame(loop);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(frame);
    };

    resize();
    draw(performance.now());
    start();

    const observer = new ResizeObserver(() => {
      resize();
      if (!running) draw(performance.now());
    });
    observer.observe(canvas);

    const themeObserver = new MutationObserver(() => {
      if (!running) draw(performance.now());
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const onVisibility = () => {
      if (document.hidden) stop();
      else if (reduced.matches) draw(performance.now());
      else start();
    };
    const onMotionPreference = () => {
      if (reduced.matches) {
        stop();
        draw(performance.now());
      } else start();
    };
    document.addEventListener("visibilitychange", onVisibility);
    reduced.addEventListener("change", onMotionPreference);

    return () => {
      stop();
      observer.disconnect();
      themeObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      reduced.removeEventListener("change", onMotionPreference);
    };
  }, []);

  return <div className={`chain-backdrop chain-backdrop-${variant}`} aria-hidden="true"><canvas ref={canvasRef} /></div>;
}
