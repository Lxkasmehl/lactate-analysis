import { describe, expect, it } from "vitest";
import { layout } from "./graph";

const node = (id: string, coach = false) => ({ id, name: id, email: `${id}@example.com`, sessions: 4, lastSeen: null, coach, managed: false, connected: true, coachViews30: 0 });

describe("group layout", () => {
  const nodes = [node("c1", true), node("a1"), node("a2"), node("c2", true), node("b1")];
  const edges = [
    { coach: "c1", athlete: "a1", status: "active" as const, since: null, views30: 0, lastView: null },
    { coach: "c1", athlete: "a2", status: "pending" as const, since: null, views30: 0, lastView: null },
    { coach: "c2", athlete: "b1", status: "active" as const, since: null, views30: 0, lastView: null },
  ];
  const at = Object.fromEntries(layout(nodes, edges).map((n) => [n.id, n]));
  const dist = (a: string, b: string) => Math.hypot(at[a].x - at[b].x, at[a].y - at[b].y);

  it("places everyone at a finite spot, the same way every time", () => {
    for (const n of Object.values(at)) expect(Number.isFinite(n.x) && Number.isFinite(n.y)).toBe(true);
    expect(layout(nodes, edges).map((n) => [n.x, n.y])).toEqual(Object.values(at).map((n) => [n.x, n.y]));
  });

  it("keeps a group together and apart from the other group", () => {
    expect(dist("c1", "a1")).toBeLessThan(dist("a1", "b1"));
    expect(dist("c2", "b1")).toBeLessThan(dist("c2", "a1"));
    expect(dist("a1", "a2")).toBeGreaterThan(20); // no overlap
  });
});
