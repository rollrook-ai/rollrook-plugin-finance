import type { Category, Transaction } from "../finance-model.js";
import { FinanceModel } from "../finance-model.js";
import { FinanceStats } from "../finance-stats.js";
import { FinanceTime } from "../finance-time.js";
import { Money } from "../money.js";
import { Dom } from "./dom.js";
import { FinanceBoard } from "./finance-board.js";
import { Icons } from "./icons.js";
import { Menu } from "./menu.js";
import { PeoplePicker } from "./people-picker.js";

/**
 * The transactions, newest first, under a heading for each day with what
 * was spent that day. A row without a tag says so and tags in one click.
 */
export class TransactionList {
    /** The most rows drawn at once; more come as the list scrolls to its end. */
    static readonly PAGE_SIZE = 120;

    private readonly board: FinanceBoard;
    private readonly host: HTMLElement;
    private readonly is_compact: boolean;
    private shown_count = TransactionList.PAGE_SIZE;
    private list_key = "";

    /**
     * @param board - the view's board
     * @param host - the scrolling element the rows go in
     * @param options - whether it is the dock's short list
     */
    constructor(board: FinanceBoard, host: HTMLElement, options: { is_compact: boolean; limit?: number }) {
        this.board = board;
        this.host = host;
        this.is_compact = options.is_compact;
        if (options.limit !== undefined) {
            this.shown_count = options.limit;
        }
        this.host.addEventListener("scroll", () => {
            if (!this.is_compact && this.host.scrollTop + this.host.clientHeight > this.host.scrollHeight - 200) {
                this.shown_count += TransactionList.PAGE_SIZE;
                this.render();
            }
        });
    }

    /** Draw the rows. */
    render(): void {
        const list_all = this.board.list_transactions;
        const list_transactions = list_all.slice(0, this.shown_count);
        const key = `${this.board.client.document.revision}|${list_transactions.map((transaction: Transaction) => `${transaction.id}:${transaction.updated_at}`).join(",")}|${this.board.selected_transaction_id ?? ""}|${this.board.client.people.length}`;
        if (key === this.list_key) {
            return;
        }
        const is_new_list = this.list_key.split("|")[1] !== key.split("|")[1];
        this.list_key = key;
        if (list_transactions.length === 0) {
            this.host.replaceChildren(this.empty());
            return;
        }
        const fragment = document.createDocumentFragment();
        let current_day = "";
        let group: HTMLElement | undefined = undefined;
        const map_day_totals = new Map<string, number>();
        for (const transaction of list_all) {
            const day = FinanceTime.date_key(FinanceTime.parse(transaction.occurred_at));
            if (this.board.currency_of(transaction) === this.board.currency) {
                map_day_totals.set(day, (map_day_totals.get(day) ?? 0) + FinanceStats.spent(transaction));
            }
        }
        list_transactions.forEach((transaction: Transaction, index: number) => {
            const date = FinanceTime.parse(transaction.occurred_at);
            const day = FinanceTime.date_key(date);
            if (day !== current_day || group === undefined) {
                current_day = day;
                group = Dom.element("section", "day-group");
                const heading = Dom.element("div", "day-heading");
                heading.append(Dom.element("span", "day-title", TransactionList.day_title(date)));
                const total = map_day_totals.get(day) ?? 0;
                if (total !== 0 && !this.is_compact) {
                    heading.append(Dom.element("span", "day-total", Money.format(total, this.board.currency)));
                }
                group.append(heading);
                fragment.append(group);
            }
            const row = this.row(transaction);
            if (is_new_list && index < 24 && !Dom.is_reduced_motion()) {
                row.classList.add("is-entering");
                row.style.animationDelay = `${index * 14}ms`;
            }
            group.append(row);
        });
        this.host.replaceChildren(fragment);
    }

    private row(transaction: Transaction): HTMLElement {
        const document = this.board.client.document;
        const category = FinanceModel.category(document, transaction.category_id);
        const account = FinanceModel.account(document, transaction.account_id);
        const is_untagged = FinanceBoard.is_untagged(transaction);
        const row = Dom.element("div", "tx-row");
        row.tabIndex = 0;
        row.setAttribute("role", "button");
        row.classList.toggle("is-selected", transaction.id === this.board.selected_transaction_id);
        row.classList.toggle("is-untagged", is_untagged);
        row.addEventListener("click", () => this.board.select_transaction(transaction.id));
        row.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                this.board.select_transaction(transaction.id);
            }
        });
        row.append(TransactionList.mark(transaction, category));
        const body = Dom.element("div", "tx-body");
        const title = Dom.element("div", "tx-title", TransactionList.title(document, transaction));
        const meta = Dom.element("div", "tx-meta");
        if (is_untagged) {
            const tag = Dom.element("button", "tag-missing");
            tag.type = "button";
            tag.append(Dom.icon(Icons.TAG, "tag-missing-icon"), Dom.element("span", "", "Tag"));
            tag.title = "Pick a tag";
            tag.addEventListener("click", (event: MouseEvent) => {
                event.stopPropagation();
                Menu.open({ element: tag }, document.list_categories.map((candidate: Category) => ({
                    kind: "item" as const,
                    label: candidate.name,
                    action: () => this.board.send({ kind: "update_transaction", id: transaction.id, changes: { category_id: candidate.id } }),
                })));
            });
            meta.append(tag);
        } else if (category !== undefined) {
            const chip = Dom.element("span", "tx-category");
            chip.style.setProperty("--tag-color", category.color);
            chip.append(Dom.element("span", "color-dot"), Dom.element("span", "", category.name));
            meta.append(chip);
        }
        if (!this.is_compact && account !== undefined) {
            meta.append(Dom.element("span", "tx-account", account.name));
        }
        if (transaction.note !== "" && !this.is_compact) {
            meta.append(Dom.element("span", "tx-note", transaction.note));
        }
        body.append(title, meta);
        row.append(body);
        if (transaction.list_participants.length > 0) {
            const people = Dom.element("div", "tx-people");
            for (const participant of transaction.list_participants.slice(0, 3)) {
                people.append(PeoplePicker.avatar(participant));
            }
            row.append(people);
        }
        const amount_box = Dom.element("div", "tx-amount-box");
        const currency = account?.currency ?? Money.DEFAULT_CURRENCY;
        const amount = Dom.element("div", `tx-amount is-${transaction.kind}`, TransactionList.amount_text(transaction, currency));
        amount_box.append(amount);
        if (transaction.has_time) {
            amount_box.append(Dom.element("div", "tx-time", FinanceTime.parse(transaction.occurred_at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })));
        }
        row.append(amount_box);
        return row;
    }

    private empty(): HTMLElement {
        const empty = Dom.element("div", "list-empty");
        empty.append(Dom.icon(this.board.is_untagged_only ? Icons.CHECK : Icons.LIST, "empty-icon"));
        empty.append(Dom.element("div", "empty-text", this.board.is_untagged_only ? "Everything has a tag" : "Nothing here"));
        return empty;
    }

    /**
     * @param transaction - a transaction
     * @param category - its tag
     * @returns its round mark: the tag's color, the kind's icon
     */
    static mark(transaction: Transaction, category: Category | undefined): HTMLElement {
        const icon = transaction.kind === "transfer"
            ? Icons.TRANSFER
            : transaction.kind === "correction"
                ? Icons.SCALE
                : transaction.kind === "refund"
                    ? Icons.UNDO
                    : transaction.kind === "income"
                        ? Icons.ARROW_DOWN_LEFT
                        : Icons.ARROW_UP_RIGHT;
        const mark = Dom.icon(icon, category === undefined ? "tx-mark is-plain" : "tx-mark");
        if (category !== undefined) {
            mark.style.setProperty("--tag-color", category.color);
        }
        return mark;
    }

    /**
     * @param document - the document
     * @param transaction - a transaction
     * @returns what the row is called: the merchant, or what the transaction is
     */
    static title(document: Parameters<typeof FinanceModel.account>[0], transaction: Transaction): string {
        if (transaction.kind === "transfer") {
            const counter = transaction.counter_account_id === null ? undefined : FinanceModel.account(document, transaction.counter_account_id);
            return transaction.merchant !== "" ? transaction.merchant : `To ${counter?.name ?? "account"}`;
        }
        if (transaction.kind === "correction") {
            return "Balance correction";
        }
        return transaction.merchant === "" ? TransactionList.kind_title(transaction) : transaction.merchant;
    }

    /**
     * @param transaction - a transaction
     * @param currency - its account's currency
     * @returns its amount with a sign for money in and out
     */
    static amount_text(transaction: Transaction, currency: string): string {
        if (transaction.kind === "transfer") {
            return Money.format(Math.abs(transaction.amount), currency);
        }
        return Money.format(transaction.amount, currency, { is_signed: true }).replace("-", "−");
    }

    private static kind_title(transaction: Transaction): string {
        return transaction.kind === "income" ? "Income" : transaction.kind === "refund" ? "Refund" : "Expense";
    }

    private static day_title(date: Date): string {
        const today = FinanceTime.date_key(new Date());
        const key = FinanceTime.date_key(date);
        if (key === today) {
            return "Today";
        }
        if (key === FinanceTime.date_key(FinanceTime.add_days(new Date(), -1))) {
            return "Yesterday";
        }
        const is_this_year = date.getFullYear() === new Date().getFullYear();
        return date.toLocaleDateString(undefined, is_this_year ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
    }
}
