import type { Account } from "../finance-model.js";
import { FinanceModel } from "../finance-model.js";
import type { CategoryShare, PeriodSummary, StatsPoint } from "../finance-stats.js";
import { FinanceStats } from "../finance-stats.js";
import { FinanceTime } from "../finance-time.js";
import { Money } from "../money.js";
import { AccountDialogs } from "./account-dialogs.js";
import { BarList, DonutChart, LineChart } from "./charts.js";
import type { BarItem, LineChartData } from "./charts.js";
import { Dom } from "./dom.js";
import type { ChartMode, FinanceBoard } from "./finance-board.js";
import { Icons } from "./icons.js";
import { Segmented } from "./segmented.js";

/**
 * The statistics of the period: the account picked, what was spent and
 * earned beside the period before, spending or the balance over the period
 * as a line, spending by tag as a donut, and by account as bars.
 */
export class OverviewView {
    static readonly SPENDING_COLORS: [string, string] = ["#8b7cf6", "#ef6f8e"];

    static readonly BALANCE_COLORS: [string, string] = ["#2fbf9b", "#5aa9f0"];

    private readonly board: FinanceBoard;
    private readonly host: HTMLElement;
    private readonly hero = Dom.element("div", "account-hero");
    private readonly tiles = Dom.element("div", "stat-tiles");
    private readonly line = new LineChart({ is_compact: false });
    private readonly donut = new DonutChart();
    private readonly legend = Dom.element("div", "donut-legend");
    private readonly bars = new BarList();
    private readonly chart_title = Dom.element("h2", "card-title");
    private readonly chart_legend = Dom.element("div", "chart-legend");
    private readonly mode_control: Segmented;
    private readonly accounts_card = Dom.element("section", "card bars-card");
    private is_number_revealed = false;
    private rendered_key = "";

    /**
     * @param board - the view's board
     * @param host - the scrolling element it fills
     */
    constructor(board: FinanceBoard, host: HTMLElement) {
        this.board = board;
        this.host = host;
        this.mode_control = new Segmented({
            label: "Chart",
            list_choices: [{ key: "spending", label: "Spending" }, { key: "balance", label: "Balance" }],
            class_name: "segmented",
            on_select: (key: string) => {
                this.board.chart_mode = key === "balance" ? "balance" : "spending";
                this.board.changed();
            },
        });
        const chart_card = Dom.element("section", "card chart-card");
        const chart_header = Dom.element("div", "card-header");
        chart_header.append(this.chart_title, this.chart_legend, Dom.element("span", "rr-grow"), this.mode_control.element);
        this.line.element.classList.add("main-chart");
        chart_card.append(chart_header, this.line.element);
        const donut_card = Dom.element("section", "card donut-card");
        const donut_header = Dom.element("div", "card-header");
        donut_header.append(Dom.element("h2", "card-title", "By tag"));
        const donut_body = Dom.element("div", "donut-body");
        donut_body.append(this.donut.element, this.legend);
        donut_card.append(donut_header, donut_body);
        this.donut.on_hover((key: string | null) => {
            for (const row of this.legend.querySelectorAll<HTMLElement>(".legend-row")) {
                row.classList.toggle("is-hovered", row.dataset["key"] === key);
                row.classList.toggle("is-dimmed", key !== null && row.dataset["key"] !== key);
            }
        });
        const accounts_header = Dom.element("div", "card-header");
        accounts_header.append(Dom.element("h2", "card-title", "By account"));
        this.accounts_card.append(accounts_header, this.bars.element);
        const grid = Dom.element("div", "overview-grid");
        grid.append(donut_card, this.accounts_card);
        const content = Dom.element("div", "overview");
        content.append(this.hero, this.tiles, chart_card, grid);
        this.host.append(content);
    }

    /** Draw the statistics for what the board shows. */
    render(): void {
        const summary = this.board.summary;
        const key = `${this.board.client.document.revision}|${this.board.account_id ?? ""}|${summary.period.start.getTime()}|${summary.period.unit}|${summary.currency}|${this.board.chart_mode}|${this.is_number_revealed}`;
        if (key === this.rendered_key) {
            return;
        }
        this.rendered_key = key;
        this.render_hero(this.board.account);
        this.render_tiles(summary);
        this.render_chart(summary, this.board.chart_mode);
        this.render_donut(summary);
        this.render_bars(summary);
    }

    private render_hero(account: Account | undefined): void {
        this.hero.hidden = account === undefined;
        if (account === undefined) {
            return;
        }
        const document = this.board.client.document;
        const balance = FinanceModel.balance(document, account);
        this.hero.className = `account-hero is-${account.kind}`;
        const identity = Dom.element("div", "hero-identity");
        identity.append(Dom.icon(AccountDialogs.MAP_KIND_ICONS[account.kind], "hero-icon"));
        const names = Dom.element("div", "hero-names");
        names.append(Dom.element("div", "hero-name", account.name));
        const detail = Dom.element("div", "hero-detail");
        const institution = [account.institution, account.card === null ? "" : AccountDialogs.MAP_NETWORK_TITLES[account.card.network]].filter((part: string) => part !== "" && part !== "Other");
        if (institution.length > 0) {
            detail.append(Dom.element("span", "", institution.join(" · ")));
        }
        if (account.number !== "") {
            const number = Dom.element("span", "hero-number", this.is_number_revealed ? account.number : Money.mask(account.number));
            const reveal = Dom.icon_button(this.is_number_revealed ? Icons.EYE_OFF : Icons.EYE, this.is_number_revealed ? "Hide the number" : "Show the number", "icon-button small");
            reveal.addEventListener("click", () => {
                this.is_number_revealed = !this.is_number_revealed;
                this.render();
            });
            detail.append(number, reveal);
        }
        names.append(detail);
        identity.append(names);
        const figures = Dom.element("div", "hero-figures");
        figures.append(Dom.element("div", "hero-balance", Money.format(balance, account.currency).replace("-", "−")));
        if (account.card?.credit_limit !== null && account.card?.credit_limit !== undefined && account.card.card_type === "credit") {
            const limit = account.card.credit_limit;
            const used = Math.max(-balance, 0);
            const meter = Dom.element("div", "credit-meter");
            const fill = Dom.element("span", "credit-fill");
            meter.title = `${Money.format(used, account.currency)} of ${Money.format(limit, account.currency)} used`;
            meter.append(fill);
            requestAnimationFrame(() => requestAnimationFrame(() => {
                fill.style.width = `${Math.min(100, (used / Math.max(limit, 1)) * 100)}%`;
            }));
            const available = Dom.element("div", "hero-available", `${Money.format(limit - used, account.currency, { is_whole: true })} available`);
            figures.append(meter, available);
        }
        const actions = Dom.element("div", "hero-actions");
        const adjust = Dom.element("button", "hero-button");
        adjust.type = "button";
        adjust.append(Dom.icon(Icons.SCALE, "hero-button-icon"), Dom.element("span", "", "Correct balance"));
        adjust.addEventListener("click", () => AccountDialogs.adjust(this.board, account));
        const edit = Dom.element("button", "hero-button");
        edit.type = "button";
        edit.append(Dom.icon(Icons.PENCIL, "hero-button-icon"), Dom.element("span", "", "Edit"));
        edit.addEventListener("click", () => AccountDialogs.edit(this.board, account));
        actions.append(adjust, edit);
        this.hero.replaceChildren(identity, figures, actions);
    }

    private render_tiles(summary: PeriodSummary): void {
        const currency = summary.currency;
        const previous_name = OverviewView.previous_name(summary);
        const spent_change = FinanceStats.change(summary.spent, summary.previous_spent);
        const income_change = FinanceStats.change(summary.income, summary.previous_income);
        const net = Money.round(summary.income - summary.spent, currency);
        const list_tiles = [
            OverviewView.tile("Spent", Money.format(summary.spent, currency), spent_change, true, `${previous_name}: ${Money.format(summary.previous_spent, currency)}`, "is-primary"),
            OverviewView.tile("Income", Money.format(summary.income, currency), income_change, false, `${previous_name}: ${Money.format(summary.previous_income, currency)}`, ""),
            OverviewView.tile("Net", Money.format(net, currency, { is_signed: true }).replace("-", "−"), null, false, "", net < 0 ? "is-negative" : ""),
        ];
        const untagged = this.board.untagged_count;
        const untagged_tile = Dom.element("button", untagged > 0 ? "stat-tile is-action is-attention" : "stat-tile is-action");
        untagged_tile.type = "button";
        untagged_tile.title = untagged > 0 ? "Show what still needs a tag" : "";
        untagged_tile.append(Dom.element("div", "stat-label", "Untagged"));
        const value = Dom.element("div", "stat-value");
        value.append(Dom.element("span", "", String(untagged)));
        if (untagged > 0) {
            value.append(Dom.icon(Icons.CHEVRON_RIGHT, "stat-chevron"));
        } else {
            value.append(Dom.icon(Icons.CHECK, "stat-check"));
        }
        untagged_tile.append(value);
        untagged_tile.addEventListener("click", () => {
            if (untagged > 0) {
                this.board.show_untagged(true);
            }
        });
        this.tiles.replaceChildren(...list_tiles, untagged_tile);
    }

    private render_chart(summary: PeriodSummary, mode: ChartMode): void {
        this.mode_control.show(mode);
        const currency = summary.currency;
        const is_current = this.board.is_current_period;
        const now = new Date();
        let last_index: number | null = null;
        if (is_current) {
            const index = summary.list_points.findIndex((point: StatsPoint, position: number) => {
                const next = summary.list_points[position + 1];
                return point.start <= now && (next === undefined || next.start > now);
            });
            last_index = index < 0 ? null : index;
        }
        const list_labels = summary.list_points.map((point: StatsPoint) => OverviewView.point_label(point.start, summary.period.unit));
        const list_ticks = OverviewView.ticks(summary);
        const period_name = FinanceTime.title(summary.period, now);
        const previous_name = OverviewView.previous_name(summary);
        this.chart_title.textContent = mode === "spending" ? "Spending" : "Balance";
        this.chart_legend.replaceChildren(
            OverviewView.legend_item(period_name, mode === "spending" ? OverviewView.SPENDING_COLORS : OverviewView.BALANCE_COLORS, false),
        );
        if (mode === "spending") {
            this.chart_legend.append(OverviewView.legend_item(previous_name, OverviewView.SPENDING_COLORS, true));
        }
        const data: LineChartData = mode === "spending"
            ? {
                list_values: summary.list_points.map((point: StatsPoint) => point.cumulative),
                list_compare: summary.list_previous_cumulative.slice(0, summary.list_points.length),
                list_labels,
                list_ticks,
                last_index,
                format_value: (value: number) => Money.format(value, currency),
                format_axis: (value: number) => Money.compact(value, currency),
                value_label: period_name,
                compare_label: previous_name,
                list_colors: OverviewView.SPENDING_COLORS,
            }
            : {
                list_values: summary.list_points.map((point: StatsPoint) => point.balance),
                list_compare: [],
                list_labels,
                list_ticks,
                last_index,
                format_value: (value: number) => Money.format(value, currency),
                format_axis: (value: number) => Money.compact(value, currency),
                value_label: "Balance",
                compare_label: "",
                list_colors: OverviewView.BALANCE_COLORS,
            };
        this.line.render(data);
    }

    private render_donut(summary: PeriodSummary): void {
        const currency = summary.currency;
        const list_shares = summary.list_categories;
        this.donut.render(
            list_shares.map((share: CategoryShare) => ({ key: share.category_id ?? "untagged", label: share.name, value: share.spent, color: share.color })),
            Money.format(summary.spent, currency, { is_whole: summary.spent >= 1000 }),
            "Spent",
            (value: number) => Money.format(value, currency),
        );
        const total = summary.spent;
        this.legend.replaceChildren(...list_shares.map((share: CategoryShare) => {
            const key = share.category_id ?? "untagged";
            const row = Dom.element("button", "legend-row");
            row.type = "button";
            row.dataset["key"] = key;
            const dot = Dom.element("span", "legend-dot");
            dot.style.background = share.color;
            row.append(
                dot,
                Dom.element("span", "legend-name", share.name),
                Dom.element("span", "legend-share", `${total <= 0 ? 0 : Math.round((share.spent / total) * 100)}%`),
                Dom.element("span", "legend-value", Money.format(share.spent, currency)),
            );
            row.addEventListener("pointerenter", () => this.donut.highlight(key));
            row.addEventListener("pointerleave", () => this.donut.highlight(null));
            row.addEventListener("click", () => this.board.filter_category(key));
            return row;
        }));
        if (list_shares.length === 0) {
            this.legend.append(Dom.element("div", "legend-empty", "Nothing spent"));
        }
    }

    private render_bars(summary: PeriodSummary): void {
        const document = this.board.client.document;
        this.accounts_card.hidden = this.board.account_id !== null;
        const list_items: BarItem[] = summary.list_accounts.map((share, index: number) => {
            const account = FinanceModel.account(document, share.account_id);
            return {
                key: share.account_id,
                label: account === undefined ? share.name : account.name,
                value: share.spent,
                color: OverviewView.bar_color(index),
            };
        });
        this.bars.render(list_items, (value: number) => Money.format(value, summary.currency), (key: string) => this.board.select_account(key));
    }

    private static bar_color(index: number): string {
        const list_colors = ["#8b7cf6", "#5aa9f0", "#2fbf9b", "#ef6f8e", "#e36bd0", "#4cc3e0"];
        return list_colors[index % list_colors.length] ?? "#8b7cf6";
    }

    private static tile(label: string, value: string, change: number | null, is_spending: boolean, tooltip: string, class_name: string): HTMLElement {
        const tile = Dom.element("div", `stat-tile ${class_name}`.trim());
        tile.append(Dom.element("div", "stat-label", label));
        const row = Dom.element("div", "stat-value-row");
        row.append(Dom.element("div", "stat-value", value));
        const percent = change === null ? 0 : Math.round(Math.abs(change) * 100);
        if (change !== null && Number.isFinite(change) && percent > 0) {
            const is_up = change > 0;
            const chip = Dom.element("span", `change-chip ${is_up === is_spending ? "is-worse" : "is-better"}`);
            chip.append(Dom.icon(is_up ? Icons.TREND_UP : Icons.TREND_DOWN, "change-icon"), Dom.element("span", "", `${percent}%`));
            chip.title = tooltip;
            row.append(chip);
        }
        tile.append(row);
        return tile;
    }

    private static legend_item(label: string, list_colors: [string, string], is_compare: boolean): HTMLElement {
        const item = Dom.element("span", "legend-item");
        const swatch = Dom.element("span", is_compare ? "legend-line is-compare" : "legend-line");
        if (!is_compare) {
            swatch.style.background = `linear-gradient(90deg, ${list_colors[0]}, ${list_colors[1]})`;
        }
        item.append(swatch, Dom.element("span", "", label));
        return item;
    }

    private static previous_name(summary: PeriodSummary): string {
        if (summary.period.unit === "day") {
            return "Day before";
        }
        if (summary.period.unit === "week") {
            return "Week before";
        }
        return summary.previous.start.toLocaleDateString(undefined, { month: "long" });
    }

    private static point_label(start: Date, unit: string): string {
        if (unit === "day") {
            return start.toLocaleTimeString(undefined, { hour: "numeric" });
        }
        return start.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
    }

    private static ticks(summary: PeriodSummary): { index: number; label: string }[] {
        const list_points = summary.list_points;
        if (summary.period.unit === "day") {
            return [0, 6, 12, 18, 23].map((index: number) => ({
                index,
                label: list_points[index]?.start.toLocaleTimeString(undefined, { hour: "numeric" }) ?? "",
            }));
        }
        if (summary.period.unit === "week") {
            return list_points.map((point: StatsPoint, index: number) => ({ index, label: point.start.toLocaleDateString(undefined, { weekday: "short" }) }));
        }
        const list_ticks: { index: number; label: string }[] = [];
        list_points.forEach((point: StatsPoint, index: number) => {
            const day = point.start.getDate();
            if (day === 1 || day % 7 === 1 || index === list_points.length - 1) {
                list_ticks.push({ index, label: point.start.toLocaleDateString(undefined, { day: "numeric", month: "short" }) });
            }
        });
        return list_ticks.filter((tick, position: number, list_all) => position === 0 || tick.index - (list_all[position - 1]?.index ?? 0) >= 4);
    }
}
