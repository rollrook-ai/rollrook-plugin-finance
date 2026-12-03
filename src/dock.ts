import "@rollrook-ai/sdk/theme.css";
import "./styles/finance.css";
import "./styles/charts.css";
import "./styles/dock.css";
import { events, theme, ui } from "@rollrook-ai/sdk";
import manifest from "../rollrook-plugin.json";
import type { StatsPoint } from "./finance-stats.js";
import { FinanceStats } from "./finance-stats.js";
import { FinanceTime } from "./finance-time.js";
import { Money } from "./money.js";
import { BoardControls } from "./ui/board-controls.js";
import { LineChart } from "./ui/charts.js";
import { Dom } from "./ui/dom.js";
import { FinanceBoard } from "./ui/finance-board.js";
import { Icons } from "./ui/icons.js";
import { OverviewView } from "./ui/overview-view.js";
import { TransactionDetail } from "./ui/transaction-detail.js";
import { TransactionList } from "./ui/transaction-list.js";

if (import.meta.env.DEV) {
    const { MockHost } = await import("@rollrook-ai/sdk/mock");
    MockHost.install({ manifest });
}

/**
 * The dock's glance: what the period cost beside the one before with its
 * curve, what still needs a tag, and the period's transactions; one opens
 * in a panel sliding over the list.
 */
class FinanceDock {
    static readonly MINUTE_MS = 60_000;

    static readonly PAGE_VIEW_ID = "page";

    static readonly RECENT_LIMIT = 40;

    static readonly SET_RELATIVE_TITLES = new Set(["Today", "Yesterday", "This week", "Last week", "This month"]);

    private readonly board = new FinanceBoard();
    private readonly spark = new LineChart({ is_compact: true });
    private shown_badge: string | undefined | null = null;

    async start(): Promise<void> {
        theme.follow();
        const board = this.board;
        const unit = BoardControls.unit(board);
        const fetch = BoardControls.fetch(board, true);
        const add = Dom.icon_button(Icons.PLUS, "Add a transaction", "icon-button toolbar-icon-button");
        const expand = Dom.icon_button(Icons.EXPAND, "Open the full page", "icon-button toolbar-icon-button");
        expand.addEventListener("click", () => {
            ui.open_view(FinanceDock.PAGE_VIEW_ID).catch((err: unknown) => console.error(err));
        });
        Dom.by_id("unit").replaceWith(unit.element);
        Dom.by_id("fetch").replaceWith(fetch.element);
        Dom.by_id("add").replaceWith(add);
        Dom.by_id("expand").replaceWith(expand);
        const summary_host = Dom.by_id("summary");
        const untagged_host = Dom.by_id("untagged");
        const list = new TransactionList(board, Dom.by_id("recent"), { is_compact: true, limit: FinanceDock.RECENT_LIMIT });
        const detail = new TransactionDetail(board, Dom.by_id("detail"), () => board.select_transaction(null));
        add.addEventListener("click", () => detail.open_draft());
        const summary = this.summary(summary_host);
        board.listen(() => {
            unit.render();
            fetch.render();
            summary();
            this.untagged(untagged_host);
            list.render();
            detail.render();
            document.body.classList.toggle("has-detail", board.selected_transaction !== undefined || detail.is_drafting);
            add.disabled = board.client.document.list_accounts.length === 0;
            this.badge();
        });
        events.on("visibility", (change) => {
            if (change.is_shown) {
                board.client.read_people().catch((err: unknown) => console.error(err));
                board.changed();
            }
        });
        setInterval(() => board.changed(), FinanceDock.MINUTE_MS);
        board.changed();
        await board.start();
    }

    private summary(host: HTMLElement): () => void {
        const board = this.board;
        const title = Dom.element("div", "dock-period");
        const value = Dom.element("div", "dock-spent");
        const chip_holder = Dom.element("span", "dock-change");
        const income = Dom.element("div", "dock-income");
        const top = Dom.element("div", "dock-summary-top");
        const figures = Dom.element("div", "dock-figures");
        const value_row = Dom.element("div", "dock-value-row");
        value_row.append(value, chip_holder);
        figures.append(title, value_row, income);
        top.append(figures);
        this.spark.element.classList.add("dock-spark");
        host.append(top, this.spark.element);
        return () => {
            const stats = board.summary;
            const currency = stats.currency;
            title.textContent = FinanceDock.spent_title(FinanceTime.title(stats.period, new Date()), stats.period.unit);
            value.textContent = Money.format(stats.spent, currency);
            income.textContent = stats.income > 0 ? `${Money.format(stats.income, currency)} in` : "";
            income.hidden = stats.income <= 0;
            chip_holder.replaceChildren();
            const change = FinanceStats.change(stats.spent, stats.previous_spent);
            if (change !== null && Number.isFinite(change) && Math.round(Math.abs(change) * 100) > 0) {
                const is_up = change > 0;
                const chip = Dom.element("span", `change-chip ${is_up ? "is-worse" : "is-better"}`);
                chip.append(Dom.icon(is_up ? Icons.TREND_UP : Icons.TREND_DOWN, "change-icon"), Dom.element("span", "", `${Math.round(Math.abs(change) * 100)}%`));
                chip.title = `Before: ${Money.format(stats.previous_spent, currency)}`;
                chip_holder.append(chip);
            }
            const now = new Date();
            const index = board.is_current_period
                ? stats.list_points.findIndex((point: StatsPoint, position: number) => point.start <= now && (stats.list_points[position + 1]?.start ?? new Date(8.64e15)) > now)
                : -1;
            this.spark.render({
                list_values: stats.list_points.map((point: StatsPoint) => point.cumulative),
                list_compare: stats.list_previous_cumulative.slice(0, stats.list_points.length),
                list_labels: [],
                list_ticks: [],
                last_index: index < 0 ? null : index,
                format_value: (amount: number) => Money.format(amount, currency),
                format_axis: (amount: number) => Money.compact(amount, currency),
                value_label: "",
                compare_label: "",
                list_colors: OverviewView.SPENDING_COLORS,
            });
        };
    }

    private static spent_title(period_title: string, unit: string): string {
        if (FinanceDock.SET_RELATIVE_TITLES.has(period_title)) {
            return `Spent ${period_title.toLowerCase()}`;
        }
        if (unit === "day") {
            return `Spent on ${period_title}`;
        }
        return unit === "week" ? `Spent ${period_title}` : `Spent in ${period_title}`;
    }

    private untagged(host: HTMLElement): void {
        const board = this.board;
        const count = board.untagged_count;
        host.replaceChildren();
        if (board.is_untagged_only) {
            const back = Dom.element("button", "dock-banner is-active");
            back.type = "button";
            back.append(Dom.icon(Icons.TAG, "banner-icon"), Dom.element("span", "banner-text", count === 0 ? "Everything has a tag" : `${count} to tag`), Dom.icon(Icons.CLOSE, "banner-close"));
            back.title = "Show the period again";
            back.addEventListener("click", () => board.show_untagged(false));
            host.append(back);
            return;
        }
        if (count === 0) {
            return;
        }
        const banner = Dom.element("button", "dock-banner");
        banner.type = "button";
        banner.append(Dom.icon(Icons.TAG, "banner-icon"), Dom.element("span", "banner-text", `${count} ${count === 1 ? "transaction needs" : "transactions need"} a tag`), Dom.icon(Icons.CHEVRON_RIGHT, "banner-chevron"));
        banner.addEventListener("click", () => board.show_untagged(true));
        host.append(banner);
    }

    private badge(): void {
        const count = this.board.untagged_count;
        const text = count === 0 ? undefined : String(count);
        if (text === this.shown_badge) {
            return;
        }
        this.shown_badge = text;
        ui.badge(text).catch((err: unknown) => console.error(err));
    }
}

new FinanceDock().start().catch((err: unknown) => console.error(err));
