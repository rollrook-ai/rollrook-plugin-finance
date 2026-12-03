import { describe, expect, it } from "vitest";
import { FinanceModel } from "../src/finance-model.js";
import { FinanceStats } from "../src/finance-stats.js";
import { FinanceTime } from "../src/finance-time.js";
import { NOW, account, sample, transaction } from "./fixtures.js";

describe("FinanceStats", () => {
    it("counts expenses less refunds as spending and leaves transfers and corrections out", () => {
        const summary = FinanceStats.summary(sample(), FinanceTime.period("month", NOW), "SGD");
        expect(summary.spent).toBe(12.5 + 84.2 - 20);
        expect(summary.income).toBe(0);
        expect(summary.previous_income).toBe(3000);
        expect(summary.list_points).toHaveLength(31);
        expect(summary.list_points[30]?.cumulative).toBe(76.7);
        expect(summary.list_points[0]?.spent).toBe(84.2);
    });

    it("shares spending by category, the untagged under No tag", () => {
        const summary = FinanceStats.summary(sample(), FinanceTime.period("month", NOW), "SGD");
        expect(summary.list_categories.map((share) => [share.name, share.spent])).toEqual([
            ["No tag", 84.2],
            ["Dining", 12.5],
        ]);
        expect(summary.untagged_count).toBe(1);
    });

    it("lines the period before up step by step", () => {
        const document = FinanceModel.apply(sample(), {
            kind: "add_transactions",
            list_transactions: [transaction("nov", { amount: -40, occurred_at: "2026-11-02T09:00:00+08:00" })],
        }, NOW);
        const summary = FinanceStats.summary(document, FinanceTime.period("month", NOW), "SGD");
        expect(summary.previous_spent).toBe(40);
        expect(summary.list_previous_cumulative[0]).toBe(0);
        expect(summary.list_previous_cumulative[1]).toBe(40);
        expect(FinanceStats.change(summary.spent, summary.previous_spent)).toBeCloseTo((76.7 - 40) / 40);
    });

    it("draws a day in hours and a week from Monday", () => {
        const day = FinanceStats.summary(sample(), FinanceTime.period("day", new Date("2026-12-02T18:00:00+08:00")), "SGD");
        expect(day.list_points).toHaveLength(24);
        expect(day.list_points[12]?.spent).toBe(12.5);
        expect(day.list_points[15]?.spent).toBe(-20);
        const week = FinanceTime.period("week", NOW);
        expect(FinanceTime.date_key(week.start)).toBe("2026-11-30");
    });

    it("totals the balance of every account in a currency, cards owing against it", () => {
        const document = FinanceModel.apply(sample(), { kind: "add_account", account: account("usd", { currency: "USD", opening_balance: 500 }) }, NOW);
        const list_sgd = document.list_accounts.filter((kept) => kept.currency === "SGD");
        expect(FinanceStats.total_balance(document, list_sgd)).toBe(3726.7);
        expect(FinanceStats.currencies(document)).toEqual(["SGD", "USD"]);
    });

    it("sums any range by merchant", () => {
        const totals = FinanceStats.range_totals(sample(), new Date("2026-11-01T00:00:00+08:00"), new Date("2026-12-04T00:00:00+08:00"), "SGD");
        expect(totals.spent).toBe(76.7);
        expect(totals.income).toBe(3000);
        expect(totals.count).toBe(6);
        expect(totals.list_merchants[0]).toEqual({ merchant: "FreshMart", spent: 84.2, count: 1 });
    });
});
