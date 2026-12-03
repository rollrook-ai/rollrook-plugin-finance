import { describe, expect, it } from "vitest";
import { FinanceError } from "../src/finance-error.js";
import { FinanceModel } from "../src/finance-model.js";
import { NOW, account, build, sample, transaction } from "./fixtures.js";

describe("FinanceModel", () => {
    it("seeds the categories the user asked for", () => {
        const names = FinanceModel.initial().list_categories.map((category) => category.name);
        expect(names).toEqual(["Dining", "Transport", "Groceries", "Shopping", "Housing", "Investment", "Tax", "Token subscription", "Income", "Transfer"]);
        expect(new Set(FinanceModel.initial().list_categories.map((category) => category.color)).size).toBe(names.length);
    });

    it("balances an account from its opening balance, its own transactions and transfers into it", () => {
        const document = sample();
        const everyday = FinanceModel.account(document, "everyday");
        const visa = FinanceModel.account(document, "visa");
        const kite = FinanceModel.account(document, "kite");
        expect(everyday && FinanceModel.balance(document, everyday)).toBe(1000 - 84.2 + 3000 - 150);
        expect(visa && FinanceModel.balance(document, visa)).toBe(-200 - 12.5 + 150 + 20);
        expect(kite && FinanceModel.balance(document, kite)).toBe(3.4);
        expect(everyday && FinanceModel.balance(document, everyday, new Date("2026-11-26T00:00:00+08:00"))).toBe(4000);
    });

    it("keeps the mail senders lowercased and unique and gives a card its details", () => {
        const document = sample();
        expect(FinanceModel.account(document, "everyday")?.list_mail_senders).toEqual(["alerts@harborbank.example"]);
        const added = build([{ kind: "add_account", account: account("bare", { kind: "card" }) }]);
        expect(FinanceModel.account(added, "bare")?.card?.card_type).toBe("debit");
    });

    it("refuses a card under anything but a bank account, and a currency change once there are transactions", () => {
        const document = sample();
        expect(() => FinanceModel.apply(document, { kind: "add_account", account: account("x", { kind: "card", parent_id: "kite" }) }, NOW)).toThrow(FinanceError);
        expect(() => FinanceModel.apply(document, { kind: "update_account", id: "everyday", changes: { currency: "USD" } }, NOW)).toThrow(FinanceError);
        expect(() => FinanceModel.apply(document, { kind: "add_account", account: account("y", { currency: "dollars" }) }, NOW)).toThrow(FinanceError);
    });

    it("fills a transfer's arriving amount in the same currency and needs it across currencies", () => {
        const document = sample();
        expect(FinanceModel.transaction(document, "pay-card")?.counter_amount).toBe(150);
        const with_usd = FinanceModel.apply(document, { kind: "add_account", account: account("usd", { currency: "USD" }) }, NOW);
        const transfer = transaction("fx", { kind: "transfer", amount: -135, counter_account_id: "usd" });
        expect(() => FinanceModel.apply(with_usd, { kind: "add_transactions", list_transactions: [transfer] }, NOW)).toThrow(/needs what arrived/);
        const paid = FinanceModel.apply(with_usd, { kind: "add_transactions", list_transactions: [{ ...transfer, counter_amount: 100 }] }, NOW);
        const usd = FinanceModel.account(paid, "usd");
        expect(usd && FinanceModel.balance(paid, usd)).toBe(100);
    });

    it("signs amounts by kind", () => {
        expect(FinanceModel.signed_amount("expense", 12.345, "SGD")).toBe(-12.35);
        expect(FinanceModel.signed_amount("refund", -5, "SGD")).toBe(5);
        expect(FinanceModel.signed_amount("transfer", 50, "SGD")).toBe(-50);
        expect(FinanceModel.signed_amount("correction", -3.4, "SGD")).toBe(-3.4);
        expect(FinanceModel.signed_amount("expense", 1200.4, "JPY")).toBe(-1200);
    });

    it("re-signs an amount when the kind changes and clears a transfer's other side", () => {
        const document = FinanceModel.apply(sample(), { kind: "update_transaction", id: "pay-card", changes: { kind: "income", amount: 150 } }, NOW);
        const changed = FinanceModel.transaction(document, "pay-card");
        expect(changed?.amount).toBe(150);
        expect(changed?.counter_account_id).toBeNull();
    });

    it("puts deletions in the trash and restores them", () => {
        const deleted = FinanceModel.apply(sample(), { kind: "delete_transactions", list_ids: ["lunch", "groceries"], trash_id: "t1" }, NOW);
        expect(deleted.list_transactions.map((kept) => kept.id)).not.toContain("lunch");
        const restored = FinanceModel.apply(deleted, { kind: "restore", trash_id: "t1" }, NOW);
        expect(restored.list_transactions.map((kept) => kept.id)).toContain("groceries");
        expect(restored.list_trash).toEqual([]);
    });

    it("deletes a bank account with its cards, unless another account sent it money", () => {
        expect(() => FinanceModel.apply(sample(), { kind: "delete_account", id: "visa", trash_id: "t" }, NOW)).toThrow(/received transfers/);
        const deleted = FinanceModel.apply(sample(), { kind: "delete_account", id: "everyday", trash_id: "t" }, NOW);
        expect(deleted.list_accounts.map((kept) => kept.id)).toEqual(["kite"]);
        expect(deleted.list_trash[0]?.list_accounts).toHaveLength(2);
        const restored = FinanceModel.apply(deleted, { kind: "restore", trash_id: "t" }, NOW);
        expect(restored.list_accounts).toHaveLength(3);
    });

    it("untags transactions when their category goes", () => {
        const document = FinanceModel.apply(sample(), { kind: "delete_category", id: "category-dining" }, NOW);
        expect(FinanceModel.transaction(document, "lunch")?.category_id).toBeNull();
        expect(() => FinanceModel.apply(document, { kind: "add_category", category: { id: "c", name: "income", color: "#123456" } }, NOW)).toThrow(/already/);
    });

    it("moves the fetch mark forward only", () => {
        let document = FinanceModel.apply(sample(), { kind: "mark_fetched", account_id: "everyday", through: "2026-12-02T08:00:00+08:00", run_at: "2026-12-03T10:00:00+08:00" }, NOW);
        document = FinanceModel.apply(document, { kind: "mark_fetched", account_id: "everyday", through: "2026-11-30T08:00:00+08:00", run_at: "2026-12-03T11:00:00+08:00" }, NOW);
        expect(FinanceModel.account(document, "everyday")?.fetch).toEqual({ last_message_at: "2026-12-02T08:00:00+08:00", last_run_at: "2026-12-03T11:00:00+08:00" });
    });

    describe("find_duplicate", () => {
        const candidate = { account_id: "visa", amount: -12.5, occurred_at: "2026-12-02T12:34:00+08:00", has_time: true, merchant: "KOPI CORNER #12", message_id: null };

        it("matches the same charge at nearly the same time", () => {
            expect(FinanceModel.find_duplicate(sample(), candidate)?.id).toBe("lunch");
            expect(FinanceModel.find_duplicate(sample(), { ...candidate, occurred_at: "2026-12-02T13:30:00+08:00" })).toBeUndefined();
            expect(FinanceModel.find_duplicate(sample(), { ...candidate, merchant: "Noodle House" })).toBeUndefined();
        });

        it("matches the same message and amount, and keeps two messages apart", () => {
            const document = FinanceModel.apply(sample(), { kind: "add_transactions", list_transactions: [transaction("m", { account_id: "kite", amount: -5, message_id: "77" })] }, NOW);
            expect(FinanceModel.find_duplicate(document, { ...candidate, account_id: "kite", amount: -5, message_id: "77", occurred_at: "2026-11-01T00:00:00+08:00" })?.id).toBe("m");
            expect(FinanceModel.find_duplicate(document, { ...candidate, account_id: "kite", amount: -5, message_id: "78", merchant: "Kopi Corner", occurred_at: "2026-12-02T12:30:00+08:00" })).toBeUndefined();
        });

        it("matches the other side of a transfer recorded from the paying account", () => {
            expect(FinanceModel.find_duplicate(sample(), { ...candidate, amount: 150, merchant: "Payment received", occurred_at: "2026-11-29T09:00:00+08:00" })?.id).toBe("pay-card");
        });

        it("matches a date without a time on the same day", () => {
            expect(FinanceModel.find_duplicate(sample(), { ...candidate, has_time: false, occurred_at: "2026-12-02T12:00:00+08:00" })?.id).toBe("lunch");
        });
    });
});
