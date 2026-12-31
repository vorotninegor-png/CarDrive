import type { Vector3 } from 'three';
import { Driver, pointIndex } from './driver';
import type { Network } from './network';

export const carColors = [0xe76130, 0x58b9ee, 0xa4c641, 0xd86ac5];
const palette = ['#71879a', '#94acbf', '#bbd0df', '#e4edf6'];

export function raceMap(container: HTMLElement, background: HTMLCanvasElement, overlay: HTMLCanvasElement) {
  const ink = background.getContext('2d')!;
  const dots = overlay.getContext('2d')!;
  let width = 0, height = 0, pixelRatio = 0, markerScale = 1;
  let current: Network | undefined;
  let entrants: { player: Driver; opponents: Driver[]; colors: readonly number[] } | undefined;
  let factor = 1, x0 = 0, y0 = 0;
  const px = (p: Vector3) => p.x + .48 * p.y;
  const py = (p: Vector3) => p.z - .65 * p.y;
  const x = (p: Vector3) => x0 + factor * px(p);
  const y = (p: Vector3) => y0 + factor * py(p);

  function drawRoute(network: Network) {
    if (!width || !height) return;
    ink.clearRect(0, 0, width, height);
    if (!network.base.points.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let low = Infinity, high = -Infinity;
    for (const route of network.courses) for (const { position: p } of route.points) {
      minX = Math.min(minX, px(p));
      minY = Math.min(minY, py(p));
      maxX = Math.max(maxX, px(p));
      maxY = Math.max(maxY, py(p));
      low = Math.min(low, p.y);
      high = Math.max(high, p.y);
    }
    const padding = 11 * markerScale;
    factor = Math.min((width - 2 * padding) / Math.max(1, maxX - minX), (height - 2 * padding) / Math.max(1, maxY - minY));
    x0 = (width - (minX + maxX) * factor) / 2;
    y0 = (height - (minY + maxY) * factor) / 2;
    const layers = palette.map(() => new Path2D());
    for (const { points } of network.courses) for (let i = 1; i < points.length; i++) {
      const a = points[i - 1].position, b = points[i].position;
      const layer = Math.min(layers.length - 1, Math.floor(layers.length * ((a.y + b.y) / 2 - low) / Math.max(4, high - low)));
      layers[layer].moveTo(x(a), y(a));
      layers[layer].lineTo(x(b), y(b));
    }
    ink.lineCap = 'round';
    layers.forEach((path, level) => {
      ink.lineWidth = 3.2 * markerScale;
      ink.strokeStyle = '#14202e';
      ink.stroke(path);
      ink.lineWidth = 1.65 * markerScale;
      ink.strokeStyle = palette[level];
      ink.stroke(path);
    });
    const start = network.base.points[0];
    const across = start.right.clone().multiplyScalar(Math.max(network.count * .92, 4 * markerScale / factor));
    const a = start.position.clone().sub(across);
    const b = start.position.clone().add(across);
    ink.beginPath();
    ink.moveTo(x(a), y(a));
    ink.lineTo(x(b), y(b));
    ink.lineWidth = 2.3 * markerScale;
    ink.strokeStyle = '#ebfd9f';
    ink.stroke();
  }

  function dot(driver: Driver, color: number, player: boolean) {
    const xs = driver.course.points;
    if (!xs.length) return;
    const index = pointIndex(driver.course, driver.distance);
    const a = xs[index], b = xs[index + 1] ?? a;
    const t = Math.min(1, (driver.distance - a.s) / Math.max(.001, b.s - a.s));
    const free = driver.state === 'crashed' ? driver.fallingPosition : driver.jumping ? driver.airPosition : null;
    // Keep a falling car's marker readable if it leaves the mapped area.
    const edge = 6 * markerScale;
    const xx = free ? Math.max(edge, Math.min(width - edge, x(free))) : x(a.position) + (x(b.position) - x(a.position)) * t;
    const yy = free ? Math.max(edge, Math.min(height - edge, y(free))) : y(a.position) + (y(b.position) - y(a.position)) * t;
    dots.beginPath();
    dots.arc(xx, yy, (player ? 4.5 : 3.1) * markerScale, 0, Math.PI * 2);
    dots.fillStyle = '#' + color.toString(16).padStart(6, '0');
    dots.fill();
    dots.lineWidth = (player ? 2 : 1) * markerScale;
    dots.strokeStyle = player ? '#fff' : '#101b2a';
    dots.stroke();
  }

  function drawCars(player: Driver, opponents: Driver[], colors: readonly number[]) {
    if (!width || !height) return;
    dots.clearRect(0, 0, width, height);
    opponents.forEach((driver, index) => dot(driver, colors[index + 1], false));
    dot(player, colors[0], true);
  }

  const observer = new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width), h = Math.round(entry.contentRect.height);
    const ratio = Math.min(2, window.devicePixelRatio);
    if (w < 24 || h < 24 || (w === width && h === height && ratio === pixelRatio)) return;
    width = w;
    height = h;
    pixelRatio = ratio;
    markerScale = Math.max(.7, Math.min(1.55, width / 256, height / 150));
    for (const context of [ink, dots]) {
      context.canvas.width = Math.round(w * ratio);
      context.canvas.height = Math.round(h * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    if (current) drawRoute(current);
    if (entrants) drawCars(entrants.player, entrants.opponents, entrants.colors);
  });
  observer.observe(container);

  return {
    destroy() { observer.disconnect(); },
    trace(network: Network) {
      if (current === network) return;
      current = network;
      drawRoute(network);
    },
    update(player: Driver, opponents: Driver[], colors: readonly number[] = carColors) {
      entrants = { player, opponents, colors };
      drawCars(player, opponents, colors);
    },
  };
}
