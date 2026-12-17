import type { NetworkData } from "./shared";

export type Node = NetworkData["nodes"][number] & { x: number; y: number; r: number };

/** Force layout: nodes push each other apart, connections pull together, a weak pull to the middle keeps
 * separate groups on screen. Deterministic (start positions on a spiral), so the picture doesn't jump. */
export function layout(nodes: NetworkData["nodes"], edges: NetworkData["edges"]): Node[] {
  const ns: Node[] = nodes.map((n, i) => {
    const angle = i * 2.399963; // golden angle
    const radius = 30 * Math.sqrt(i + 1);
    return { ...n, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, r: Math.min(18, 6 + Math.sqrt(n.sessions) * 1.4) + (n.coach ? 3 : 0) };
  });
  const index = new Map(ns.map((n, i) => [n.id, i]));
  const links = edges.map((e) => [index.get(e.coach), index.get(e.athlete)]).filter((p): p is [number, number] => p[0] != null && p[1] != null);
  // Fruchterman-Reingold: repulsion k²/d between all, attraction d²/k along connections, a weak pull to the middle.
  const k = 70;
  const steps = 300;
  for (let step = 0; step < steps; step++) {
    const limit = 40 * (1 - step / steps) + 1; // cooling: big moves first, fine-tuning at the end
    const fx = new Array(ns.length).fill(0), fy = new Array(ns.length).fill(0);
    for (let i = 0; i < ns.length; i++) {
      for (let j = i + 1; j < ns.length; j++) {
        let dx = ns[i].x - ns[j].x, dy = ns[i].y - ns[j].y;
        let d = Math.hypot(dx, dy);
        if (d < 0.01) { dx = 0.01 * (i - j); dy = 0.01; d = Math.hypot(dx, dy); }
        const f = (k * k) / d;
        fx[i] += (dx / d) * f; fy[i] += (dy / d) * f;
        fx[j] -= (dx / d) * f; fy[j] -= (dy / d) * f;
      }
    }
    for (const [i, j] of links) {
      const dx = ns[i].x - ns[j].x, dy = ns[i].y - ns[j].y;
      const d = Math.max(0.01, Math.hypot(dx, dy));
      const f = (d * d) / k;
      fx[i] -= (dx / d) * f; fy[i] -= (dy / d) * f;
      fx[j] += (dx / d) * f; fy[j] += (dy / d) * f;
    }
    ns.forEach((n, i) => {
      fx[i] -= n.x * 0.15; fy[i] -= n.y * 0.15;
      const len = Math.hypot(fx[i], fy[i]);
      if (len > 0) {
        n.x += (fx[i] / len) * Math.min(len, limit);
        n.y += (fy[i] / len) * Math.min(len, limit);
      }
    });
  }
  return ns;
}
