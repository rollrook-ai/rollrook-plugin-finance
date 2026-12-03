import { describe, expect, it } from "vitest";
import { Charts } from "../src/ui/charts.js";

describe("Charts", () => {
    it("draws a smooth path through every point without overshooting a flat stretch", () => {
        const path = Charts.smooth_path([
            { x: 0, y: 10 },
            { x: 10, y: 10 },
            { x: 20, y: 0 },
            { x: 30, y: 0 },
        ]);
        expect(path.startsWith("M0.00,10.00")).toBe(true);
        expect(path.split(" C")).toHaveLength(4);
        const list_numbers = path.replace(/[MC]/g, " ").trim().split(/[\s,]+/).map(Number);
        const list_ys = list_numbers.filter((_value: number, index: number) => index % 2 === 1);
        expect(Math.max(...list_ys)).toBeLessThanOrEqual(10);
        expect(Math.min(...list_ys)).toBeGreaterThanOrEqual(0);
    });

    it("draws nothing for no points and a move for one", () => {
        expect(Charts.smooth_path([])).toBe("");
        expect(Charts.smooth_path([{ x: 3, y: 4 }])).toBe("M3,4");
    });

    it("picks round axis values covering the range", () => {
        expect(Charts.nice_ticks(0, 5600, 4)).toEqual([0, 2000, 4000, 6000]);
        expect(Charts.nice_ticks(-120, 380, 4)).toEqual([-200, 0, 200, 400]);
    });

    it("eases within 0 and 1 whatever the progress", () => {
        expect(Charts.ease_out(-0.5)).toBe(0);
        expect(Charts.ease_out(2)).toBe(1);
        expect(Charts.ease_out(0.5)).toBeGreaterThan(0.5);
    });
});
