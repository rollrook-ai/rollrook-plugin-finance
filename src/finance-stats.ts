import type { Account, Category, FinanceDocument, Transaction } from "./finance-model.js";
import { FinanceModel } from "./finance-model.js";
import type { Period } from "./finance-time.js";
import { FinanceTime } from "./finance-time.js";
import { Money } from "./money.js";

/** One step of a period's chart. */
export interface StatsPoint {
    start: Date;
    /** Spent in this step. */
    spent: number;
    /** Spent from the period's start to this step's end. */
    cumulative: number;
    /** The balance of every account in the currency at this step's end. */
    balance: number;
}

/** Spending under one category; `category_id` null for what has no tag. */
export interface CategoryShare {
    category_id: string | null;
    name: string;
    color: string;
    spent: number;
    count: number;
}

/** Spending from one account. */
export interface AccountShare {
    account_id: string;
    name: string;
    spent: number;
}

/** Spending at one merchant. */
export interface MerchantShare {
    merchant: string;
    spent: number;
    count: number;
}

/** What a span of time holds in one currency. */
export interface RangeTotals {
    spent: number;
    income: number;
    /** Transactions in the span, of every kind. */
    count: number;
    untagged_count: number;
    list_categories: CategoryShare[];
    list_accounts: AccountShare[];
    list_merchants: MerchantShare[];
}

/** A period's spending and income in one currency, beside the period before it. */
export interface PeriodSummary {
    currency: string;
    period: Period;
    previous: Period;
    spent: number;
    income: number;
    previous_spent: number;
    previous_income: number;
    list_points: StatsPoint[];
    /** The period before's cumulative spending, step for step. */
    list_previous_cumulative: number[];
    list_categories: CategoryShare[];
    list_accounts: AccountShare[];
    untagged_count: number;
}

/**
 * The statistics: what counts as spending and income, summed by period,
 * category and account. Spending is expenses less refunds; transfers between
 * the user's own accounts and balance corrections count as neither.
 */
export class FinanceStats {
    /** The color of spending with no category. */
    static readonly UNTAGGED_COLOR = "#9aa3b5";

    static readonly UNTAGGED_NAME = "No tag";

    /**
     * @param transaction - a transaction
     * @returns what it adds to spending: positive for an expense, negative for a refund, 0 otherwise
     */
    static spent(transaction: Transaction): number {
        if (transaction.kind === "expense" || transaction.kind === "refund") {
            return -transaction.amount;
        }
        return 0;
    }

    /**
     * @param transaction - a transaction
     * @returns what it adds to income: the amount of an income, 0 otherwise
     */
    static income(transaction: Transaction): number {
        return transaction.kind === "income" ? transaction.amount : 0;
    }

    /**
     * @param document - the document
     * @returns every currency of the accounts not archived, the one with most transactions first
     */
    static currencies(document: FinanceDocument): string[] {
        const map_counts = new Map<string, number>();
        for (const account of document.list_accounts) {
            if (!account.is_archived) {
                map_counts.set(account.currency, map_counts.get(account.currency) ?? 0);
            }
        }
        for (const transaction of document.list_transactions) {
            const account = FinanceModel.account(document, transaction.account_id);
            if (account !== undefined && map_counts.has(account.currency)) {
                map_counts.set(account.currency, (map_counts.get(account.currency) ?? 0) + 1);
            }
        }
        return [...map_counts.entries()].sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0])).map((entry) => entry[0]);
    }

    /**
     * Sum a period in one currency.
     *
     * @param document - the document
     * @param period - the period
     * @param currency - the currency; only accounts in it count
     * @param account_id - one account only, or undefined for all
     * @returns the summary
     */
    static summary(document: FinanceDocument, period: Period, currency: string, account_id?: string): PeriodSummary {
        const list_accounts = document.list_accounts.filter((account: Account) => account.currency === currency && (account_id === undefined || account.id === account_id));
        const set_account_ids = new Set(list_accounts.map((account: Account) => account.id));
        const list_in_currency = document.list_transactions.filter((transaction: Transaction) => set_account_ids.has(transaction.account_id));
        const previous = FinanceTime.shift(period, -1);
        const list_buckets = FinanceTime.buckets(period);
        const list_previous_buckets = FinanceTime.buckets(previous);
        const list_spent = list_buckets.map(() => 0);
        const list_previous_spent = list_previous_buckets.map(() => 0);
        const map_categories = new Map<string | null, CategoryShare>();
        const map_accounts = new Map<string, number>();
        let income = 0;
        let previous_income = 0;
        let untagged_count = 0;
        for (const transaction of list_in_currency) {
            const occurred = FinanceTime.parse(transaction.occurred_at);
            const spent = FinanceStats.spent(transaction);
            if (FinanceTime.contains(period, occurred)) {
                income += FinanceStats.income(transaction);
                const index = FinanceStats.bucket_index(list_buckets, occurred);
                list_spent[index] = (list_spent[index] ?? 0) + spent;
                if (spent !== 0) {
                    FinanceStats.add_share(document, map_categories, transaction, spent);
                    map_accounts.set(transaction.account_id, (map_accounts.get(transaction.account_id) ?? 0) + spent);
                }
                if (transaction.category_id === null && transaction.kind !== "correction") {
                    untagged_count += 1;
                }
            } else if (FinanceTime.contains(previous, occurred)) {
                previous_income += FinanceStats.income(transaction);
                const index = FinanceStats.bucket_index(list_previous_buckets, occurred);
                list_previous_spent[index] = (list_previous_spent[index] ?? 0) + spent;
            }
        }
        const list_points: StatsPoint[] = [];
        let cumulative = 0;
        list_buckets.forEach((start: Date, index: number) => {
            cumulative += list_spent[index] ?? 0;
            const bucket_end = list_buckets[index + 1] ?? period.end;
            list_points.push({
                start,
                spent: Money.round(list_spent[index] ?? 0, currency),
                cumulative: Money.round(cumulative, currency),
                balance: FinanceStats.total_balance(document, list_accounts, new Date(bucket_end.getTime() - 1)),
            });
        });
        let previous_cumulative = 0;
        const list_previous_cumulative = list_previous_spent.map((spent: number) => {
            previous_cumulative += spent;
            return Money.round(previous_cumulative, currency);
        });
        return {
            currency,
            period,
            previous,
            spent: Money.round(cumulative, currency),
            income: Money.round(income, currency),
            previous_spent: Money.round(previous_cumulative, currency),
            previous_income: Money.round(previous_income, currency),
            list_points,
            list_previous_cumulative,
            list_categories: [...map_categories.values()]
                .map((share: CategoryShare) => ({ ...share, spent: Money.round(share.spent, currency) }))
                .filter((share: CategoryShare) => share.spent > 0)
                .sort((first: CategoryShare, second: CategoryShare) => second.spent - first.spent),
            list_accounts: [...map_accounts.entries()]
                .map(([id, spent]: [string, number]) => ({
                    account_id: id,
                    name: FinanceModel.account(document, id)?.name ?? id,
                    spent: Money.round(spent, currency),
                }))
                .filter((share: AccountShare) => share.spent > 0)
                .sort((first: AccountShare, second: AccountShare) => second.spent - first.spent),
            untagged_count,
        };
    }

    /**
     * Sum a span of time in one currency.
     *
     * @param document - the document
     * @param from - its first moment
     * @param to - the moment it ends, not included
     * @param currency - the currency; only accounts in it count
     * @param account_id - one account only, or undefined for all
     * @returns the totals, the shares largest first
     */
    static range_totals(document: FinanceDocument, from: Date, to: Date, currency: string, account_id?: string): RangeTotals {
        const map_categories = new Map<string | null, CategoryShare>();
        const map_accounts = new Map<string, number>();
        const map_merchants = new Map<string, MerchantShare>();
        let spent_total = 0;
        let income = 0;
        let count = 0;
        let untagged_count = 0;
        for (const transaction of document.list_transactions) {
            const account = FinanceModel.account(document, transaction.account_id);
            const occurred = FinanceTime.parse(transaction.occurred_at);
            if (account === undefined || account.currency !== currency || (account_id !== undefined && account.id !== account_id) || occurred < from || occurred >= to) {
                continue;
            }
            count += 1;
            income += FinanceStats.income(transaction);
            if (transaction.category_id === null && transaction.kind !== "correction") {
                untagged_count += 1;
            }
            const spent = FinanceStats.spent(transaction);
            if (spent === 0) {
                continue;
            }
            spent_total += spent;
            FinanceStats.add_share(document, map_categories, transaction, spent);
            map_accounts.set(account.id, (map_accounts.get(account.id) ?? 0) + spent);
            const merchant = transaction.merchant.trim() === "" ? "Unknown" : transaction.merchant.trim();
            const share = map_merchants.get(merchant.toLowerCase()) ?? { merchant, spent: 0, count: 0 };
            share.spent += spent;
            share.count += 1;
            map_merchants.set(merchant.toLowerCase(), share);
        }
        return {
            spent: Money.round(spent_total, currency),
            income: Money.round(income, currency),
            count,
            untagged_count,
            list_categories: [...map_categories.values()]
                .map((share: CategoryShare) => ({ ...share, spent: Money.round(share.spent, currency) }))
                .sort((first: CategoryShare, second: CategoryShare) => second.spent - first.spent),
            list_accounts: [...map_accounts.entries()]
                .map(([id, spent]: [string, number]) => ({ account_id: id, name: FinanceModel.account(document, id)?.name ?? id, spent: Money.round(spent, currency) }))
                .sort((first: AccountShare, second: AccountShare) => second.spent - first.spent),
            list_merchants: [...map_merchants.values()]
                .map((share: MerchantShare) => ({ ...share, spent: Money.round(share.spent, currency) }))
                .sort((first: MerchantShare, second: MerchantShare) => second.spent - first.spent),
        };
    }

    /**
     * @param document - the document
     * @param list_accounts - the accounts, all in one currency
     * @param at - the moment
     * @returns the sum of their balances then; cards owing count against it
     */
    static total_balance(document: FinanceDocument, list_accounts: readonly Account[], at?: Date): number {
        let total = 0;
        let currency = Money.DEFAULT_CURRENCY;
        for (const account of list_accounts) {
            if (account.is_archived) {
                continue;
            }
            currency = account.currency;
            if (at !== undefined && FinanceTime.day_start(account.opening_date) > at) {
                continue;
            }
            total += FinanceModel.balance(document, account, at);
        }
        return Money.round(total, currency);
    }

    /**
     * @param current - this period's amount
     * @param previous - the period before's
     * @returns the change as a fraction of the period before's, or null when it had nothing
     */
    static change(current: number, previous: number): number | null {
        if (previous === 0) {
            return null;
        }
        return (current - previous) / Math.abs(previous);
    }

    private static bucket_index(list_buckets: readonly Date[], occurred: Date): number {
        let index = 0;
        for (let candidate = 0; candidate < list_buckets.length; candidate += 1) {
            const start = list_buckets[candidate];
            if (start !== undefined && start <= occurred) {
                index = candidate;
            }
        }
        return index;
    }

    private static add_share(document: FinanceDocument, map_categories: Map<string | null, CategoryShare>, transaction: Transaction, spent: number): void {
        const category: Category | undefined = FinanceModel.category(document, transaction.category_id);
        const key = category?.id ?? null;
        const share = map_categories.get(key) ?? {
            category_id: key,
            name: category?.name ?? FinanceStats.UNTAGGED_NAME,
            color: category?.color ?? FinanceStats.UNTAGGED_COLOR,
            spent: 0,
            count: 0,
        };
        share.spent += spent;
        share.count += 1;
        map_categories.set(key, share);
    }
}
