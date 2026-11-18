import { describe, expect, it } from "vitest";
import { wirePaths } from "../../src/views/PipelineFlowWires.tsx";

const box = (left: number, top: number, w = 100, h = 60) => ({ left, top, right: left + w, bottom: top + h });

describe("pipeline list view: flow wire", () => {
  it("joins items on the same row with a straight line", () => {
    const [d] = wirePaths([box(0, 0), box(140, 0)], false);
    expect(d).toBe("M 100 30 L 140 30");
  });

  it("zig-zags to the next row: out on the right, down between the rows, back to the left, in from the left", () => {
    const paths = wirePaths([box(0, 0), box(140, 0), box(0, 120)], false);
    expect(paths).toHaveLength(2);
    const d = paths[1];
    expect(d.startsWith("M 240 30")).toBe(true); // right edge of the last item of row 1
    expect(d).toContain(" 90"); // gap between rows: (60 + 120) / 2
    expect(d.endsWith("L 0 150")).toBe(true); // left edge of the first item of row 2, at its centre
  });

  it("in a single column goes straight down", () => {
    expect(wirePaths([box(0, 0), box(0, 80)], true)).toEqual(["M 20 60 L 20 80"]);
  });
});
