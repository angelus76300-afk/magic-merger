import { Vector3 } from "three";
import type { Engine } from "../engine";

// Where a cast is on screen (the first cast seen, 2026-11-11): the cell
// projected through the camera, in the frame's CSS pixels, or null when it
// is behind the camera, outside the canvas or under one of the given cards.
export function castOnScreen(engine: Engine, x: number, y: number, cards: HTMLElement[]): { x: number; y: number } | null {
  const view = engine.view;
  const world = engine.world;
  const p = new Vector3(x - world.w / 2, view.groundAt(x, y), y - world.h / 2).project(view.orbit.camera);
  if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return null;
  const rect = engine.canvas.getBoundingClientRect();
  const sx = ((p.x + 1) / 2) * rect.width;
  const sy = ((1 - p.y) / 2) * rect.height;
  for (const card of cards) {
    if (card.hidden) continue;
    const r = card.getBoundingClientRect();
    if (sx >= r.left && sx <= r.right && sy >= r.top && sy <= r.bottom) return null;
  }
  return { x: sx, y: sy };
}

// Samples a cast four times a second for three seconds after it lands.
export function watchCast(sample: () => { x: number; y: number } | null, report: (at: { x: number; y: number } | null) => void): void {
  let k = 0;
  const timer = window.setInterval(() => {
    report(sample());
    if (++k >= 13) clearInterval(timer);
  }, 250);
}

// The ring under a selected thing (5.0, select.ts): a circle of radius r cells round (x, y) on the
// ground, as an ellipse on screen (its center and half widths in CSS pixels), or null when its center
// is behind the camera or off the canvas. Eight points of the circle, projected: the box round them.
const ringPoint = new Vector3();
export function ringOnScreen(engine: Engine, x: number, y: number, r: number): { x: number; y: number; rx: number; ry: number } | null {
  const view = engine.view;
  const world = engine.world;
  const cam = view.orbit.camera;
  const rect = engine.canvas.getBoundingClientRect();
  const h = view.groundAt(x, y);
  const p = ringPoint.set(x - world.w / 2, h, y - world.h / 2).project(cam);
  if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1.05 || Math.abs(p.y) > 1.05) return null;
  const cx = ((p.x + 1) / 2) * rect.width;
  const cy = ((1 - p.y) / 2) * rect.height;
  let rx = 0;
  let ry = 0;
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const q = ringPoint.set(x + Math.cos(a) * r - world.w / 2, h, y + Math.sin(a) * r - world.h / 2).project(cam);
    if (q.z < -1 || q.z > 1) continue;
    rx = Math.max(rx, Math.abs(((q.x + 1) / 2) * rect.width - cx));
    ry = Math.max(ry, Math.abs(((1 - q.y) / 2) * rect.height - cy));
  }
  // Never smaller than a fingertip mark: it reads at phone size from far out.
  return { x: cx, y: cy, rx: Math.max(14, rx), ry: Math.max(7, ry) };
}
