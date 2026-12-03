import { Dom } from "./dom.js";

/** A point of a chart in its own pixels. */
export interface ChartPoint {
    x: number;
    y: number;
}

/** What a line chart draws. */
export interface LineChartData {
    /** The series, one value a step. */
    list_values: number[];
    /** The series compared against, drawn dashed, or empty. */
    list_compare: number[];
    /** Each step's name in the tooltip. */
    list_labels: string[];
    /** The steps named along the bottom. */
    list_ticks: { index: number; label: string }[];
    /** Steps after this one are not drawn (the future of the current period); the whole series when null. */
    last_index: number | null;
    format_value: (value: number) => string;
    format_axis: (value: number) => string;
    /** The series' name and the compared one's, in the tooltip. */
    value_label: string;
    compare_label: string;
    /** The gradient the line is drawn in, two colors. */
    list_colors: [string, string];
}

/** One slice of a donut. */
export interface DonutSlice {
    key: string;
    label: string;
    value: number;
    color: string;
}

/** One bar of a bar list. */
export interface BarItem {
    key: string;
    label: string;
    value: number;
    color: string;
}

/**
 * The views' charts, drawn in SVG: a smooth line over a gradient with a
 * glow, a donut, and a list of bars. Each animates as its data changes and
 * answers the pointer with a tooltip.
 */
export class Charts {
    static readonly SVG_NS = "http://www.w3.org/2000/svg";

    private static next_id = 0;

    /**
     * @param prefix - what the id is for
     * @returns an id unique in the page, for gradients and filters
     */
    static unique_id(prefix: string): string {
        Charts.next_id += 1;
        return `${prefix}-${Charts.next_id}`;
    }

    /**
     * @param tag - an SVG tag
     * @param map_attributes - its attributes
     * @returns the element
     */
    static svg<K extends keyof SVGElementTagNameMap>(tag: K, map_attributes: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
        const element = document.createElementNS(Charts.SVG_NS, tag);
        for (const [name, value] of Object.entries(map_attributes)) {
            element.setAttribute(name, String(value));
        }
        return element;
    }

    /**
     * A smooth path through points that never overshoots them (monotone cubic interpolation).
     *
     * @param list_points - the points, left to right
     * @returns the path's `d`
     */
    static smooth_path(list_points: readonly ChartPoint[]): string {
        const count = list_points.length;
        const first = list_points[0];
        if (first === undefined) {
            return "";
        }
        if (count === 1) {
            return `M${first.x},${first.y}`;
        }
        const list_slopes: number[] = [];
        for (let index = 0; index < count - 1; index += 1) {
            const here = list_points[index] ?? first;
            const next = list_points[index + 1] ?? here;
            const width = next.x - here.x;
            list_slopes.push(width === 0 ? 0 : (next.y - here.y) / width);
        }
        const list_tangents: number[] = [list_slopes[0] ?? 0];
        for (let index = 1; index < count - 1; index += 1) {
            const before = list_slopes[index - 1] ?? 0;
            const after = list_slopes[index] ?? 0;
            list_tangents.push(before * after <= 0 ? 0 : (before + after) / 2);
        }
        list_tangents.push(list_slopes[count - 2] ?? 0);
        for (let index = 0; index < count - 1; index += 1) {
            const slope = list_slopes[index] ?? 0;
            if (slope === 0) {
                list_tangents[index] = 0;
                list_tangents[index + 1] = 0;
                continue;
            }
            const alpha = (list_tangents[index] ?? 0) / slope;
            const beta = (list_tangents[index + 1] ?? 0) / slope;
            const length = alpha * alpha + beta * beta;
            if (length > 9) {
                const scale = 3 / Math.sqrt(length);
                list_tangents[index] = scale * alpha * slope;
                list_tangents[index + 1] = scale * beta * slope;
            }
        }
        let path = `M${first.x.toFixed(2)},${first.y.toFixed(2)}`;
        for (let index = 0; index < count - 1; index += 1) {
            const here = list_points[index] ?? first;
            const next = list_points[index + 1] ?? here;
            const third = (next.x - here.x) / 3;
            const control_1 = { x: here.x + third, y: here.y + (list_tangents[index] ?? 0) * third };
            const control_2 = { x: next.x - third, y: next.y - (list_tangents[index + 1] ?? 0) * third };
            path += ` C${control_1.x.toFixed(2)},${control_1.y.toFixed(2)} ${control_2.x.toFixed(2)},${control_2.y.toFixed(2)} ${next.x.toFixed(2)},${next.y.toFixed(2)}`;
        }
        return path;
    }

    /**
     * Round numbers for a chart's axis.
     *
     * @param minimum - the smallest value shown
     * @param maximum - the largest value shown
     * @param count - about how many lines
     * @returns the values of the lines, from the bottom, the last at or above the largest value
     */
    static nice_ticks(minimum: number, maximum: number, count: number): number[] {
        const span = maximum - minimum;
        if (span <= 0) {
            return [minimum];
        }
        const rough = span / count;
        const magnitude = 10 ** Math.floor(Math.log10(rough));
        const residual = rough / magnitude;
        const step = (residual > 5 ? 10 : residual > 2 ? 5 : residual > 1 ? 2 : 1) * magnitude;
        const list_ticks: number[] = [];
        let value = Math.floor(minimum / step) * step;
        list_ticks.push(Math.round(value * 1e6) / 1e6);
        while (value < maximum - step * 0.001) {
            value += step;
            list_ticks.push(Math.round(value * 1e6) / 1e6);
        }
        return list_ticks;
    }

    /**
     * @param progress - 0 to 1
     * @returns the progress eased out, fast then settling
     */
    static ease_out(progress: number): number {
        const clamped = Math.min(1, Math.max(0, progress));
        return 1 - (1 - clamped) ** 3;
    }
}

/**
 * A line chart: the series as a smooth curve in a gradient with a soft
 * glow, an area fading below it, the compared series dashed, round lines
 * along the values, and a rule with a tooltip following the pointer. It
 * draws in from the left the first time and when the number of steps
 * changes, and morphs from the old values otherwise.
 */
export class LineChart {
    static readonly DRAW_MS = 900;

    static readonly MORPH_MS = 520;

    static readonly AXIS_WIDTH = 46;

    static readonly TICK_COUNT = 4;

    /** The chart, sized by its container. */
    readonly element: HTMLElement;

    private readonly svg: SVGSVGElement;
    private readonly tooltip: HTMLElement;
    private readonly gradient_id = Charts.unique_id("line-gradient");
    private readonly stroke_id = Charts.unique_id("line-stroke");
    private readonly glow_id = Charts.unique_id("line-glow");
    private readonly clip_id = Charts.unique_id("line-clip");
    private readonly is_compact: boolean;
    private data: LineChartData | undefined = undefined;
    private list_shown: number[] = [];
    private list_shown_compare: number[] = [];
    private animation = 0;
    private reveal = 1;
    private hover_index: number | null = null;

    /**
     * @param options - whether it is a small chart without axes, as in the dock
     */
    constructor(options: { is_compact: boolean }) {
        this.is_compact = options.is_compact;
        this.element = Dom.element("div", options.is_compact ? "line-chart is-compact" : "line-chart");
        this.svg = Charts.svg("svg", { class: "line-chart-svg", role: "img" });
        this.tooltip = Dom.element("div", "chart-tooltip");
        this.element.append(this.svg, this.tooltip);
        new ResizeObserver(() => this.draw()).observe(this.element);
        this.svg.addEventListener("pointermove", (event: PointerEvent) => this.hover(event));
        this.svg.addEventListener("pointerleave", () => this.leave());
    }

    /**
     * Show new data, animating from what was shown.
     *
     * @param data - the series and how to name it
     */
    render(data: LineChartData): void {
        const is_same_shape = this.data !== undefined
            && this.data.list_values.length === data.list_values.length
            && this.data.last_index === data.last_index;
        const list_from = this.list_shown;
        const list_from_compare = this.list_shown_compare;
        this.data = data;
        cancelAnimationFrame(this.animation);
        if (Dom.is_reduced_motion()) {
            this.list_shown = [...data.list_values];
            this.list_shown_compare = [...data.list_compare];
            this.reveal = 1;
            this.draw();
            return;
        }
        const is_morph = is_same_shape && list_from.length === data.list_values.length;
        const reveal_from = is_morph ? this.reveal : 0;
        if (!is_morph) {
            this.list_shown = [...data.list_values];
            this.list_shown_compare = [...data.list_compare];
        }
        let started: number | null = null;
        const step = (time: number): void => {
            started ??= time;
            const elapsed = time - started;
            const morph = is_morph ? Charts.ease_out(elapsed / LineChart.MORPH_MS) : 1;
            if (is_morph) {
                this.list_shown = data.list_values.map((value: number, index: number) => (list_from[index] ?? 0) + (value - (list_from[index] ?? 0)) * morph);
                this.list_shown_compare = data.list_compare.map((value: number, index: number) => {
                    const from = list_from_compare[index] ?? value;
                    return from + (value - from) * morph;
                });
            }
            this.reveal = reveal_from + (1 - reveal_from) * Charts.ease_out(elapsed / LineChart.DRAW_MS);
            this.draw();
            if (morph < 1 || this.reveal < 1) {
                this.animation = requestAnimationFrame(step);
            }
        };
        this.reveal = reveal_from;
        this.animation = requestAnimationFrame(step);
    }

    private geometry(): { width: number; height: number; left: number; right: number; top: number; bottom: number; minimum: number; maximum: number; list_ticks: number[] } {
        const width = Math.max(this.element.clientWidth, 10);
        const height = Math.max(this.element.clientHeight, 10);
        const data = this.data;
        const list_all = [...(data?.list_values ?? []), ...(data?.list_compare ?? [])];
        let minimum = Math.min(0, ...list_all);
        let maximum = Math.max(...list_all, 0);
        if (minimum === maximum) {
            maximum = minimum + 1;
        }
        const padding = (maximum - minimum) * 0.12;
        maximum += padding;
        if (minimum < 0) {
            minimum -= padding;
        }
        let list_ticks: number[] = [];
        if (!this.is_compact) {
            list_ticks = Charts.nice_ticks(minimum, maximum, LineChart.TICK_COUNT);
            minimum = Math.min(minimum, list_ticks[0] ?? minimum);
            maximum = Math.max(maximum, list_ticks[list_ticks.length - 1] ?? maximum);
        }
        return {
            width,
            height,
            left: this.is_compact ? 2 : LineChart.AXIS_WIDTH,
            right: this.is_compact ? 4 : 14,
            top: this.is_compact ? 6 : 14,
            bottom: this.is_compact ? 4 : 26,
            minimum,
            maximum,
            list_ticks,
        };
    }

    private point(index: number, value: number, count: number, frame: ReturnType<LineChart["geometry"]>): ChartPoint {
        const plot_width = frame.width - frame.left - frame.right;
        const plot_height = frame.height - frame.top - frame.bottom;
        const x = frame.left + (count <= 1 ? plot_width / 2 : (index / (count - 1)) * plot_width);
        const y = frame.top + plot_height - ((value - frame.minimum) / (frame.maximum - frame.minimum)) * plot_height;
        return { x, y };
    }

    private draw(): void {
        const data = this.data;
        if (data === undefined) {
            return;
        }
        const frame = this.geometry();
        const count = data.list_values.length;
        const last = data.last_index === null ? count - 1 : Math.min(data.last_index, count - 1);
        const list_points = this.list_shown.slice(0, last + 1).map((value: number, index: number) => this.point(index, value, count, frame));
        const list_compare_points = this.list_shown_compare.slice(0, count).map((value: number, index: number) => this.point(index, value, count, frame));
        const [color_from, color_to] = data.list_colors;
        this.svg.setAttribute("viewBox", `0 0 ${frame.width} ${frame.height}`);
        this.svg.setAttribute("width", String(frame.width));
        this.svg.setAttribute("height", String(frame.height));
        this.svg.replaceChildren();
        const defs = Charts.svg("defs");
        const area_gradient = Charts.svg("linearGradient", { id: this.gradient_id, x1: 0, y1: 0, x2: 0, y2: 1 });
        area_gradient.append(
            Charts.svg("stop", { offset: "0%", "stop-color": color_to, "stop-opacity": 0.34 }),
            Charts.svg("stop", { offset: "55%", "stop-color": color_from, "stop-opacity": 0.12 }),
            Charts.svg("stop", { offset: "100%", "stop-color": color_from, "stop-opacity": 0 }),
        );
        const stroke_gradient = Charts.svg("linearGradient", { id: this.stroke_id, x1: 0, y1: 0, x2: 1, y2: 0 });
        stroke_gradient.append(
            Charts.svg("stop", { offset: "0%", "stop-color": color_from }),
            Charts.svg("stop", { offset: "100%", "stop-color": color_to }),
        );
        const glow = Charts.svg("filter", { id: this.glow_id, x: "-20%", y: "-60%", width: "140%", height: "220%" });
        glow.append(Charts.svg("feGaussianBlur", { stdDeviation: this.is_compact ? 2.5 : 5, result: "blur" }));
        const clip = Charts.svg("clipPath", { id: this.clip_id });
        clip.append(Charts.svg("rect", { x: 0, y: 0, width: frame.left + (frame.width - frame.left) * this.reveal + 8, height: frame.height }));
        defs.append(area_gradient, stroke_gradient, glow, clip);
        this.svg.append(defs);
        if (!this.is_compact) {
            this.svg.append(this.axes(frame, count));
        }
        if (list_compare_points.length > 1) {
            this.svg.append(Charts.svg("path", { d: Charts.smooth_path(list_compare_points), class: "line-compare" }));
        }
        const group = Charts.svg("g", { "clip-path": `url(#${this.clip_id})` });
        const line = Charts.smooth_path(list_points);
        const first = list_points[0];
        const end = list_points[list_points.length - 1];
        if (first !== undefined && end !== undefined) {
            const base = this.point(0, Math.max(frame.minimum, 0), count, frame).y;
            group.append(
                Charts.svg("path", { d: `${line} L${end.x},${base} L${first.x},${base} Z`, fill: `url(#${this.gradient_id})`, class: "line-area" }),
                Charts.svg("path", { d: line, stroke: `url(#${this.stroke_id})`, filter: `url(#${this.glow_id})`, class: "line-glow" }),
                Charts.svg("path", { d: line, stroke: `url(#${this.stroke_id})`, class: "line-stroke" }),
            );
            if (this.reveal >= 1 && data.last_index !== null && last < count - 1) {
                group.append(
                    Charts.svg("circle", { cx: end.x, cy: end.y, r: this.is_compact ? 6 : 9, fill: color_to, class: "line-pulse" }),
                    Charts.svg("circle", { cx: end.x, cy: end.y, r: this.is_compact ? 2.6 : 3.6, fill: color_to, class: "line-end" }),
                );
            }
        }
        this.svg.append(group);
        if (this.hover_index !== null) {
            this.mark_hover(frame, count, last);
        }
    }

    private axes(frame: ReturnType<LineChart["geometry"]>, count: number): SVGGElement {
        const group = Charts.svg("g", { class: "line-axes" });
        const data = this.data;
        for (const tick of frame.list_ticks) {
            const y = this.point(0, tick, count, frame).y;
            group.append(Charts.svg("line", { x1: frame.left, x2: frame.width - frame.right, y1: y, y2: y, class: tick === 0 ? "axis-line is-zero" : "axis-line" }));
            const label = Charts.svg("text", { x: frame.left - 8, y: y + 3.5, class: "axis-label", "text-anchor": "end" });
            label.textContent = data?.format_axis(tick) ?? String(tick);
            group.append(label);
        }
        for (const tick of data?.list_ticks ?? []) {
            const x = this.point(tick.index, 0, count, frame).x;
            const label = Charts.svg("text", { x, y: frame.height - 6, class: "axis-label", "text-anchor": "middle" });
            label.textContent = tick.label;
            group.append(label);
        }
        return group;
    }

    private hover(event: PointerEvent): void {
        const data = this.data;
        if (data === undefined || this.is_compact) {
            return;
        }
        const frame = this.geometry();
        const count = data.list_values.length;
        const rect = this.svg.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const plot_width = frame.width - frame.left - frame.right;
        const index = Math.round(((x - frame.left) / Math.max(plot_width, 1)) * (count - 1));
        const clamped = Math.max(0, Math.min(count - 1, index));
        if (clamped !== this.hover_index) {
            this.hover_index = clamped;
            this.draw();
        }
    }

    private leave(): void {
        this.hover_index = null;
        this.tooltip.classList.remove("is-shown");
        this.draw();
    }

    private mark_hover(frame: ReturnType<LineChart["geometry"]>, count: number, last: number): void {
        const data = this.data;
        const index = this.hover_index;
        if (data === undefined || index === null) {
            return;
        }
        const x = this.point(index, 0, count, frame).x;
        this.svg.append(Charts.svg("line", { x1: x, x2: x, y1: frame.top, y2: frame.height - frame.bottom, class: "hover-rule" }));
        const compare = data.list_compare[index];
        if (compare !== undefined) {
            const point = this.point(index, compare, count, frame);
            this.svg.append(Charts.svg("circle", { cx: point.x, cy: point.y, r: 3.2, class: "hover-dot is-compare" }));
        }
        const is_drawn = index <= last;
        const value = data.list_values[index];
        if (is_drawn && value !== undefined) {
            const point = this.point(index, value, count, frame);
            this.svg.append(
                Charts.svg("circle", { cx: point.x, cy: point.y, r: 8, fill: data.list_colors[1], class: "hover-halo" }),
                Charts.svg("circle", { cx: point.x, cy: point.y, r: 4, fill: data.list_colors[1], class: "hover-dot" }),
            );
        }
        this.tooltip.replaceChildren();
        this.tooltip.append(Dom.element("div", "tooltip-title", data.list_labels[index] ?? ""));
        if (is_drawn && value !== undefined) {
            this.tooltip.append(LineChart.tooltip_row(data.value_label, data.format_value(value), `linear-gradient(135deg, ${data.list_colors[0]}, ${data.list_colors[1]})`));
        }
        if (compare !== undefined) {
            this.tooltip.append(LineChart.tooltip_row(data.compare_label, data.format_value(compare), ""));
        }
        this.tooltip.classList.add("is-shown");
        const tooltip_width = this.tooltip.offsetWidth;
        const left = Math.min(Math.max(x - tooltip_width / 2, 4), frame.width - tooltip_width - 4);
        this.tooltip.style.transform = `translate(${left}px, ${Math.max(frame.top - 6, 0)}px)`;
    }

    private static tooltip_row(label: string, value: string, swatch: string): HTMLElement {
        const row = Dom.element("div", "tooltip-row");
        const dot = Dom.element("span", swatch === "" ? "tooltip-swatch is-compare" : "tooltip-swatch");
        if (swatch !== "") {
            dot.style.background = swatch;
        }
        row.append(dot, Dom.element("span", "tooltip-label", label), Dom.element("span", "tooltip-value", value));
        return row;
    }
}

/**
 * A donut of shares: each slice a rounded arc with a gap, sweeping in, the
 * hovered one thicker and glowing while the middle names it; the total sits
 * in the middle otherwise.
 */
export class DonutChart {
    static readonly SIZE = 200;

    static readonly RADIUS = 78;

    static readonly THICKNESS = 20;

    static readonly HOVER_THICKNESS = 27;

    static readonly GAP = 3;

    /** The chart. */
    readonly element: HTMLElement;

    private readonly svg: SVGSVGElement;
    private readonly center_value = Dom.element("div", "donut-value");
    private readonly center_label = Dom.element("div", "donut-label");
    private readonly glow_id = Charts.unique_id("donut-glow");
    private list_slices: DonutSlice[] = [];
    private total_text = "";
    private total_label = "";
    private format_value: (value: number) => string = String;
    private readonly map_arcs = new Map<string, SVGCircleElement>();
    private readonly set_hover_listeners = new Set<(key: string | null) => void>();

    constructor() {
        this.element = Dom.element("div", "donut");
        this.svg = Charts.svg("svg", { viewBox: `0 0 ${DonutChart.SIZE} ${DonutChart.SIZE}`, class: "donut-svg", role: "img" });
        const center = Dom.element("div", "donut-center");
        center.append(this.center_value, this.center_label);
        this.element.append(this.svg, center);
    }

    /**
     * @param listener - called with the hovered slice's key, or null
     */
    on_hover(listener: (key: string | null) => void): void {
        this.set_hover_listeners.add(listener);
    }

    /**
     * Draw the slices, sweeping them in.
     *
     * @param list_slices - the shares, largest first
     * @param total_text - the total, written in the middle
     * @param total_label - what the total is
     * @param format_value - how a slice's value is written
     */
    render(list_slices: DonutSlice[], total_text: string, total_label: string, format_value: (value: number) => string): void {
        this.list_slices = list_slices;
        this.total_text = total_text;
        this.total_label = total_label;
        this.format_value = format_value;
        this.map_arcs.clear();
        const total = list_slices.reduce((sum: number, slice: DonutSlice) => sum + Math.max(slice.value, 0), 0);
        const circumference = 2 * Math.PI * DonutChart.RADIUS;
        const center = DonutChart.SIZE / 2;
        this.svg.replaceChildren();
        const defs = Charts.svg("defs");
        const glow = Charts.svg("filter", { id: this.glow_id, x: "-50%", y: "-50%", width: "200%", height: "200%" });
        glow.append(Charts.svg("feGaussianBlur", { stdDeviation: 6 }));
        defs.append(glow);
        this.svg.append(defs, Charts.svg("circle", { cx: center, cy: center, r: DonutChart.RADIUS, class: "donut-track", "stroke-width": DonutChart.THICKNESS }));
        const is_single = list_slices.filter((slice: DonutSlice) => slice.value > 0).length === 1;
        const gap = is_single ? 0 : DonutChart.GAP;
        let offset = 0;
        list_slices.forEach((slice: DonutSlice, index: number) => {
            if (slice.value <= 0 || total <= 0) {
                return;
            }
            const length = (slice.value / total) * circumference;
            const drawn = Math.max(length - gap, 0.001);
            const group = Charts.svg("g", { transform: `rotate(${(offset / circumference) * 360 - 90 + (is_single ? 0 : (gap / 2 / circumference) * 360)} ${center} ${center})` });
            const halo = Charts.svg("circle", {
                cx: center,
                cy: center,
                r: DonutChart.RADIUS,
                stroke: slice.color,
                "stroke-width": DonutChart.HOVER_THICKNESS,
                "stroke-dasharray": `${drawn} ${circumference}`,
                "stroke-linecap": "butt",
                filter: `url(#${this.glow_id})`,
                class: "donut-halo",
            });
            const arc = Charts.svg("circle", {
                cx: center,
                cy: center,
                r: DonutChart.RADIUS,
                stroke: slice.color,
                "stroke-width": DonutChart.THICKNESS,
                "stroke-dasharray": `0 ${circumference}`,
                class: is_single ? "donut-arc is-whole" : "donut-arc",
            });
            arc.style.transitionDelay = Dom.is_reduced_motion() ? "0ms" : `${index * 45}ms`;
            group.append(halo, arc);
            group.addEventListener("pointerenter", () => this.highlight(slice.key));
            group.addEventListener("pointerleave", () => this.highlight(null));
            this.svg.append(group);
            this.map_arcs.set(slice.key, arc);
            requestAnimationFrame(() => requestAnimationFrame(() => arc.setAttribute("stroke-dasharray", `${drawn} ${circumference}`)));
            offset += length;
        });
        this.highlight(null);
    }

    /**
     * Raise one slice, or none.
     *
     * @param key - the slice's key, or null for the total
     */
    highlight(key: string | null): void {
        const slice = key === null ? undefined : this.list_slices.find((candidate: DonutSlice) => candidate.key === key);
        for (const [candidate, arc] of this.map_arcs) {
            arc.parentElement?.classList.toggle("is-hovered", candidate === key);
            arc.parentElement?.classList.toggle("is-dimmed", key !== null && candidate !== key);
        }
        const total = this.list_slices.reduce((sum: number, candidate: DonutSlice) => sum + Math.max(candidate.value, 0), 0);
        if (slice === undefined) {
            this.center_value.textContent = this.total_text;
            this.center_label.textContent = this.total_label;
        } else {
            this.center_value.textContent = this.format_value(slice.value);
            this.center_label.textContent = `${slice.label} · ${total <= 0 ? 0 : Math.round((slice.value / total) * 100)}%`;
        }
        for (const listener of this.set_hover_listeners) {
            listener(key);
        }
    }
}

/** Horizontal bars, each growing to its share of the largest, in its own color. */
export class BarList {
    /** The list. */
    readonly element: HTMLElement;

    constructor() {
        this.element = Dom.element("div", "bar-list");
    }

    /**
     * @param list_items - the bars, largest first
     * @param format_value - how a value is written
     * @param on_select - what a click on a bar does
     */
    render(list_items: BarItem[], format_value: (value: number) => string, on_select: (key: string) => void): void {
        const maximum = Math.max(...list_items.map((item: BarItem) => item.value), 0);
        const map_old = new Map<string, HTMLElement>();
        for (const row of this.element.querySelectorAll<HTMLElement>(".bar-row")) {
            map_old.set(row.dataset["key"] ?? "", row);
        }
        const list_rows = list_items.map((item: BarItem, index: number) => {
            const existing = map_old.get(item.key);
            const row = existing ?? Dom.element("button", "bar-row");
            if (existing === undefined && row instanceof HTMLButtonElement) {
                row.type = "button";
                row.dataset["key"] = item.key;
                row.append(Dom.element("span", "bar-label"), Dom.element("span", "bar-value"), BarList.track());
                row.addEventListener("click", () => on_select(item.key));
            }
            const label = row.querySelector(".bar-label");
            const value = row.querySelector(".bar-value");
            const fill = row.querySelector<HTMLElement>(".bar-fill");
            if (label !== null) {
                label.textContent = item.label;
            }
            if (value !== null) {
                value.textContent = format_value(item.value);
            }
            if (fill !== null) {
                fill.style.setProperty("--bar-color", item.color);
                fill.style.transitionDelay = Dom.is_reduced_motion() ? "0ms" : `${index * 40}ms`;
                const width = maximum <= 0 ? 0 : (item.value / maximum) * 100;
                if (existing === undefined) {
                    fill.style.width = "0%";
                    requestAnimationFrame(() => requestAnimationFrame(() => {
                        fill.style.width = `${width}%`;
                    }));
                } else {
                    fill.style.width = `${width}%`;
                }
            }
            return row;
        });
        this.element.replaceChildren(...list_rows);
    }

    private static track(): HTMLElement {
        const track = Dom.element("span", "bar-track");
        track.append(Dom.element("span", "bar-fill"));
        return track;
    }
}
