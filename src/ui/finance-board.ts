import { ui } from "@rollrook-ai/sdk";
import { FinanceClient } from "../finance-client.js";
import type { Account, FinanceOp, Transaction } from "../finance-model.js";
import { FinanceModel } from "../finance-model.js";
import type { PeriodSummary } from "../finance-stats.js";
import { FinanceStats } from "../finance-stats.js";
import type { Period, PeriodUnit } from "../finance-time.js";
import { FinanceTime } from "../finance-time.js";
import { Money } from "../money.js";

/** Which part of the page shows. */
export type BoardTab = "overview" | "transactions";

/** What the line chart follows. */
export type ChartMode = "spending" | "balance";

/**
 * What a view shows and what the user picked in it: the account, the
 * period, the tab, the filters and the open transaction, over the client's
 * copy of the document. Every view of the plugin draws from one board.
 */
export class FinanceBoard {
    /** The document and the changes sent to the background view. */
    readonly client: FinanceClient;

    account_id: string | null = null;
    tab: BoardTab = "overview";
    unit: PeriodUnit = "month";
    anchor: Date = new Date();
    chosen_currency: string | null = null;
    chart_mode: ChartMode = "spending";
    is_untagged_only = false;
    search_text = "";
    category_filter: string | null = null;
    selected_transaction_id: string | null = null;

    private readonly set_listeners = new Set<() => void>();
    private summary_key = "";
    private summary_cache: PeriodSummary | undefined = undefined;

    constructor() {
        this.client = new FinanceClient((message: string) => {
            ui.toast(message).catch((err: unknown) => console.error(err));
        });
        this.client.listen(() => this.changed());
    }

    /** Read the document and follow the background view. */
    async start(): Promise<void> {
        await this.client.start();
    }

    /**
     * @param listener - called after every change of the document or of what is picked
     * @returns a function that removes it
     */
    listen(listener: () => void): () => void {
        this.set_listeners.add(listener);
        return () => this.set_listeners.delete(listener);
    }

    /** Tell the listeners something changed. */
    changed(): void {
        for (const listener of [...this.set_listeners]) {
            listener();
        }
    }

    /**
     * Send a change to the background view, reporting a refusal as a toast.
     *
     * @param op - the change
     * @returns whether it could be made
     */
    send(op: FinanceOp): boolean {
        try {
            this.client.send(op);
            return true;
        } catch (err: unknown) {
            ui.toast(err instanceof Error ? err.message : String(err)).catch((toast_err: unknown) => console.error(toast_err));
            return false;
        }
    }

    /** The account picked, or undefined for all. */
    get account(): Account | undefined {
        return this.account_id === null ? undefined : FinanceModel.account(this.client.document, this.account_id);
    }

    /** The period the statistics and the transactions show. */
    get period(): Period {
        return FinanceTime.period(this.unit, this.anchor);
    }

    /** The currencies of the accounts, the most used first. */
    get currencies(): string[] {
        return FinanceStats.currencies(this.client.document);
    }

    /** The currency the statistics are in: the account's, or the one chosen, or the most used. */
    get currency(): string {
        const account = this.account;
        if (account !== undefined) {
            return account.currency;
        }
        const list_currencies = this.currencies;
        if (this.chosen_currency !== null && list_currencies.includes(this.chosen_currency)) {
            return this.chosen_currency;
        }
        return list_currencies[0] ?? Money.DEFAULT_CURRENCY;
    }

    /** The period's statistics in the currency, for the account picked. */
    get summary(): PeriodSummary {
        const key = `${this.client.document.revision}|${this.unit}|${this.period.start.getTime()}|${this.currency}|${this.account_id ?? ""}|${this.client.document.list_transactions.length}`;
        if (this.summary_cache === undefined || key !== this.summary_key) {
            this.summary_cache = FinanceStats.summary(this.client.document, this.period, this.currency, this.account_id ?? undefined);
            this.summary_key = key;
        }
        return this.summary_cache;
    }

    /** Whether the period holds today. */
    get is_current_period(): boolean {
        return FinanceTime.contains(this.period, new Date());
    }

    /** How many transactions anywhere still have no category. */
    get untagged_count(): number {
        return this.client.document.list_transactions.filter((transaction: Transaction) => FinanceBoard.is_untagged(transaction)).length;
    }

    /**
     * @param transaction - a transaction
     * @returns whether it still needs a category
     */
    static is_untagged(transaction: Transaction): boolean {
        return transaction.category_id === null && transaction.kind !== "correction";
    }

    /** The transactions the list shows, newest first: the untagged anywhere, or the period's, narrowed by the filters. */
    get list_transactions(): Transaction[] {
        const document = this.client.document;
        const period = this.period;
        const text = this.search_text.trim().toLowerCase();
        const account_id = this.account_id;
        const set_ids = account_id === null
            ? undefined
            : new Set([account_id, ...FinanceModel.cards_of(document, account_id).map((card: Account) => card.id)]);
        return document.list_transactions
            .filter((transaction: Transaction) => {
                if (set_ids !== undefined && !set_ids.has(transaction.account_id) && (transaction.counter_account_id === null || !set_ids.has(transaction.counter_account_id))) {
                    return false;
                }
                if (this.is_untagged_only) {
                    if (!FinanceBoard.is_untagged(transaction)) {
                        return false;
                    }
                } else if (!FinanceTime.contains(period, FinanceTime.parse(transaction.occurred_at))) {
                    return false;
                }
                if (this.category_filter !== null && (transaction.category_id ?? "untagged") !== this.category_filter) {
                    return false;
                }
                if (text !== "") {
                    const category = FinanceModel.category(document, transaction.category_id)?.name ?? "";
                    const names = transaction.list_participants.map((participant) => participant.name).join(" ");
                    if (!`${transaction.merchant} ${transaction.note} ${category} ${names}`.toLowerCase().includes(text)) {
                        return false;
                    }
                }
                return true;
            })
            .sort((first: Transaction, second: Transaction) => FinanceTime.parse(second.occurred_at).getTime() - FinanceTime.parse(first.occurred_at).getTime());
    }

    /** The open transaction, if it still exists. */
    get selected_transaction(): Transaction | undefined {
        return this.selected_transaction_id === null ? undefined : FinanceModel.transaction(this.client.document, this.selected_transaction_id);
    }

    /**
     * @param account_id - an account, or null for all
     */
    select_account(account_id: string | null): void {
        this.account_id = account_id;
        this.category_filter = null;
        this.changed();
    }

    /**
     * @param transaction_id - a transaction to open, or null to close it
     */
    select_transaction(transaction_id: string | null): void {
        this.selected_transaction_id = transaction_id;
        this.changed();
    }

    /**
     * @param tab - the part of the page to show
     */
    select_tab(tab: BoardTab): void {
        this.tab = tab;
        this.changed();
    }

    /**
     * @param unit - day, week or month
     */
    select_unit(unit: PeriodUnit): void {
        this.unit = unit;
        this.anchor = this.is_current_period ? new Date() : this.anchor;
        this.changed();
    }

    /**
     * @param count - periods to move, negative for earlier
     */
    shift(count: number): void {
        this.anchor = FinanceTime.shift(this.period, count).start;
        this.changed();
    }

    /** Show the period holding today. */
    go_to_today(): void {
        this.anchor = new Date();
        this.changed();
    }

    /**
     * Show only the transactions that still need a category, or all again.
     *
     * @param is_on - whether to
     */
    show_untagged(is_on: boolean): void {
        this.is_untagged_only = is_on;
        if (is_on) {
            this.tab = "transactions";
            this.category_filter = null;
        }
        this.changed();
    }

    /**
     * Show the period's transactions under one category.
     *
     * @param category_id - the category, "untagged", or null for all
     */
    filter_category(category_id: string | null): void {
        this.category_filter = category_id;
        this.is_untagged_only = false;
        if (category_id !== null) {
            this.tab = "transactions";
        }
        this.changed();
    }

    /**
     * @param transaction - a transaction
     * @returns its account's currency
     */
    currency_of(transaction: Transaction): string {
        return FinanceModel.account(this.client.document, transaction.account_id)?.currency ?? Money.DEFAULT_CURRENCY;
    }
}
