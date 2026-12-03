import "@rollrook-ai/sdk/theme.css";
import "./styles/finance.css";
import "./styles/charts.css";
import "./styles/page.css";
import { events, theme } from "@rollrook-ai/sdk";
import manifest from "../rollrook-plugin.json";
import { AccountList } from "./ui/account-list.js";
import { BoardControls } from "./ui/board-controls.js";
import type { BoardControl } from "./ui/board-controls.js";
import { Dom } from "./ui/dom.js";
import { FinanceBoard } from "./ui/finance-board.js";
import { Icons } from "./ui/icons.js";
import { OverviewView } from "./ui/overview-view.js";
import { Segmented } from "./ui/segmented.js";
import { TransactionDetail } from "./ui/transaction-detail.js";
import { TransactionList } from "./ui/transaction-list.js";

if (import.meta.env.DEV) {
    const { MockHost } = await import("@rollrook-ai/sdk/mock");
    MockHost.install({ manifest });
}

/**
 * The full page in RollRook's content area: the accounts in a column, the
 * period's statistics or its transactions, and the open transaction in a
 * panel at the right.
 */
class FinancePage {
    static readonly MINUTE_MS = 60_000;

    private readonly board = new FinanceBoard();

    async start(): Promise<void> {
        theme.follow();
        const board = this.board;
        const accounts = new AccountList(board, Dom.by_id("accounts"));
        const overview_host = Dom.by_id("overview");
        const transactions_host = Dom.by_id("transactions");
        const overview = new OverviewView(board, overview_host);
        const list = new TransactionList(board, transactions_host, { is_compact: false });
        const detail = new TransactionDetail(board, Dom.by_id("detail"), () => board.select_transaction(null));
        const tabs = new Segmented({
            label: "Show",
            list_choices: [{ key: "overview", label: "Overview" }, { key: "transactions", label: "Transactions" }],
            class_name: "segmented tab-control",
            on_select: (key: string) => {
                board.is_untagged_only = false;
                board.category_filter = null;
                board.select_tab(key === "transactions" ? "transactions" : "overview");
            },
        });
        const list_controls: BoardControl[] = [
            BoardControls.period(board),
            BoardControls.unit(board),
            BoardControls.currency(board),
            BoardControls.fetch(board, false),
        ];
        const add = Dom.element("button", "rr-primary add-button");
        add.type = "button";
        add.append(Dom.icon(Icons.PLUS, "toolbar-icon"), Dom.element("span", "", "Add"));
        add.title = "Add a transaction";
        add.addEventListener("click", () => detail.open_draft());
        Dom.by_id("tabs").replaceWith(tabs.element);
        const [period, unit, currency, fetch] = list_controls;
        if (period !== undefined && unit !== undefined && currency !== undefined && fetch !== undefined) {
            Dom.by_id("period").replaceWith(period.element);
            Dom.by_id("unit").replaceWith(unit.element);
            Dom.by_id("currency").replaceWith(currency.element);
            Dom.by_id("fetch").replaceWith(fetch.element);
        }
        Dom.by_id("add").replaceWith(add);
        const filters = this.filter_bar(Dom.by_id("filters"));
        board.listen(() => {
            tabs.show(board.tab);
            const is_overview = board.tab === "overview";
            overview_host.hidden = !is_overview;
            transactions_host.hidden = is_overview;
            for (const control of list_controls) {
                control.render();
            }
            filters();
            accounts.render();
            if (is_overview) {
                overview.render();
            } else {
                list.render();
            }
            detail.render();
            document.body.classList.toggle("has-detail", board.selected_transaction !== undefined || detail.is_drafting);
            add.disabled = board.client.document.list_accounts.length === 0;
        });
        document.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Escape" && board.selected_transaction_id !== null) {
                board.select_transaction(null);
            }
        });
        events.on("visibility", (change) => {
            if (change.is_shown) {
                board.client.read_people().catch((err: unknown) => console.error(err));
                board.changed();
            }
        });
        setInterval(() => {
            if (document.visibilityState === "visible") {
                board.changed();
            }
        }, FinancePage.MINUTE_MS);
        board.changed();
        await board.start();
    }

    private filter_bar(host: HTMLElement): () => void {
        const board = this.board;
        const search_box = Dom.element("label", "search-box");
        const search = Dom.element("input", "search-input");
        search.type = "search";
        search.placeholder = "Search";
        search.setAttribute("aria-label", "Search transactions");
        search.addEventListener("input", () => {
            board.search_text = search.value;
            board.changed();
        });
        search_box.append(Dom.icon(Icons.SEARCH, "search-icon"), search);
        const untagged = Dom.element("button", "filter-chip untagged-chip");
        untagged.type = "button";
        const untagged_count = Dom.element("span", "chip-count");
        untagged.append(Dom.icon(Icons.TAG, "chip-icon"), Dom.element("span", "", "Untagged"), untagged_count);
        untagged.addEventListener("click", () => board.show_untagged(!board.is_untagged_only));
        const category = Dom.element("button", "filter-chip is-on category-chip");
        category.type = "button";
        category.title = "Show every tag";
        category.addEventListener("click", () => board.filter_category(null));
        host.append(search_box, untagged, category);
        return () => {
            host.hidden = board.tab !== "transactions";
            const count = board.untagged_count;
            untagged_count.textContent = String(count);
            untagged.classList.toggle("is-on", board.is_untagged_only);
            untagged.classList.toggle("has-items", count > 0);
            const filter = board.category_filter;
            category.hidden = filter === null;
            if (filter !== null) {
                const found = board.client.document.list_categories.find((candidate) => candidate.id === filter);
                const dot = Dom.element("span", "color-dot");
                dot.style.background = found?.color ?? "var(--untagged)";
                category.replaceChildren(dot, Dom.element("span", "", found?.name ?? "No tag"), Dom.icon(Icons.CLOSE, "chip-close"));
            }
        };
    }
}

new FinancePage().start().catch((err: unknown) => console.error(err));
