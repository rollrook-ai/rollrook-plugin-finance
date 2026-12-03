import type { JsonObject, Person, ToolResult } from "@rollrook-ai/sdk";
import { InvalidParamsError } from "@rollrook-ai/sdk";
import { beforeEach, describe, expect, it } from "vitest";
import manifest from "../rollrook-plugin.json";
import { FinanceError } from "../src/finance-error.js";
import type { FinanceDocument, FinanceOp } from "../src/finance-model.js";
import { FinanceModel } from "../src/finance-model.js";
import type { FinanceRepository } from "../src/finance-tools.js";
import { FinanceTools } from "../src/finance-tools.js";
import { NOW, sample } from "./fixtures.js";

class MemoryRepository implements FinanceRepository {
    current: FinanceDocument;
    list_people: Person[] = [
        { id: "p-alex", name: "Alex Chen", list_addresses: ["alex@example.com"] },
        { id: "p-mei", name: "Mei Lin", list_addresses: [] },
    ];

    constructor(document: FinanceDocument) {
        this.current = document;
    }

    document(): FinanceDocument {
        return this.current;
    }

    async apply(op: FinanceOp): Promise<FinanceDocument> {
        this.current = FinanceModel.apply(this.current, op, NOW);
        return this.current;
    }

    now(): Date {
        return NOW;
    }

    async people(): Promise<Person[]> {
        return this.list_people;
    }
}

let repository = new MemoryRepository(sample());
let tools = new FinanceTools(repository);

const undo = async (result: ToolResult): Promise<ToolResult> => {
    if (result.undo === undefined) {
        throw new Error("no undo");
    }
    return tools.run(result.undo.tool, result.undo.input);
};

const records = (value: unknown): JsonObject[] => {
    if (!Array.isArray(value)) {
        throw new Error("not a list");
    }
    return value.filter((item): item is JsonObject => typeof item === "object" && item !== null && !Array.isArray(item));
};

beforeEach(() => {
    repository = new MemoryRepository(sample());
    tools = new FinanceTools(repository);
});

describe("FinanceTools", () => {
    it("declares every tool it answers, and nothing else", () => {
        const list_declared = manifest.contributes.raven.tools.map((tool) => tool.name).sort();
        expect(list_declared).toEqual([...FinanceTools.LIST_TOOLS].sort());
        const list_confirmed = manifest.contributes.raven.tools.filter((tool) => "confirm" in tool && tool.confirm === true).map((tool) => tool.name);
        expect(list_confirmed.sort()).toEqual([...FinanceTools.LIST_CONFIRMED_TOOLS].sort());
    });

    it("lists accounts with balances and only masked numbers", async () => {
        const result = await tools.run("list_accounts", {});
        const text = JSON.stringify(result);
        expect(text).not.toContain("4000 1234");
        expect(text).not.toContain("201-48213");
        const list_accounts = records(result["accounts"]);
        expect(list_accounts.map((item) => item["number"])).toEqual(["•••• 2137", "•••• 9010", "•••• 4471"]);
        expect(list_accounts[1]?.["card"]).toMatchObject({ credit_limit: 5000, available_credit: 4957.5 });
        expect(result["net_balance_by_currency"]).toEqual({ SGD: 3726.7 });
    });

    it("adds an account by kind and finds it by the last digits, with an undo", async () => {
        const added = await tools.run("add_account", { kind: "card", name: "Travel Card", currency: "sgd", number: "5555 0000 1111 2233", parent_account: "Everyday", network: "mastercard", card_type: "debit", mail_senders: ["cards@harborbank.example"] });
        expect(added["account"]).toMatchObject({ number: "•••• 2233", currency: "SGD", institution: "Test Bank", parent_account_id: "everyday" });
        const found = await tools.run("list_transactions", { account: "2233" });
        expect(found["count"]).toBe(0);
        await undo(added);
        expect(repository.current.list_accounts).toHaveLength(3);
    });

    it("corrects a balance with a correction entry, not spending", async () => {
        const result = await tools.run("adjust_balance", { account: "Kite Pay", balance: 10, note: "Matched the app" });
        expect(result["balance"]).toBe(10);
        expect(result["correction"]).toMatchObject({ kind: "correction", amount: 6.6 });
        const summary = await tools.run("spending_summary", { period: "month" });
        expect(summary["spent"]).toBe(76.7);
        await undo(result);
        expect(repository.current.list_transactions.filter((kept) => kept.kind === "correction")).toHaveLength(1);
    });

    it("records mail transactions once, however often they are read", async () => {
        const input: JsonObject = {
            account: "Rewards Visa",
            transactions: [
                { amount: 18.4, merchant: "Banyan Bistro", occurred_at: "2026-12-03T08:15", message_id: 9001, category: "dining", participants: ["@Alex-Chen", "Mei", "Sam"] },
                { amount: 12.5, merchant: "Kopi Corner", occurred_at: "2026-12-02T12:33", message_id: 9002 },
                { amount: 150, kind: "income", merchant: "Payment received", occurred_at: "2026-11-28T18:00", message_id: 9003 },
            ],
        };
        const first = await tools.run("record_transactions", input);
        expect(records(first["added"])).toHaveLength(1);
        expect(records(first["skipped"]).map((item) => item["recorded_as"])).toEqual(["lunch", "pay-card"]);
        const added = records(first["added"])[0];
        expect(added).toMatchObject({ amount: -18.4, category: "Dining", participants: ["Alex Chen", "Mei Lin", "Sam"], source: "mail" });
        const again = await tools.run("record_transactions", input);
        expect(records(again["added"])).toHaveLength(0);
        expect(again["summary"]).toBe("Nothing new for Rewards Visa");
        const transaction = repository.current.list_transactions.find((kept) => kept.message_id === "9001");
        expect(transaction?.list_participants).toEqual([
            { person_id: "p-alex", name: "Alex Chen" },
            { person_id: "p-mei", name: "Mei Lin" },
            { person_id: null, name: "Sam" },
        ]);
    });

    it("records a transfer between own accounts that the statistics leave out", async () => {
        await tools.run("add_transaction", { account: "everyday", kind: "transfer", amount: 50, to_account: "Kite Pay", occurred_at: "2026-12-03T09:00" });
        const kite = FinanceModel.account(repository.current, "kite");
        expect(kite && FinanceModel.balance(repository.current, kite)).toBe(53.4);
        const summary = await tools.run("spending_summary", { period: "day" });
        expect(summary["spent"]).toBe(0);
        await expect(tools.run("add_transaction", { account: "everyday", kind: "transfer", amount: 50 })).rejects.toBeInstanceOf(InvalidParamsError);
    });

    it("tags, notes and untags a transaction, and its undo puts it back", async () => {
        const result = await tools.run("update_transaction", { id: "groceries", category: "Groceries", note: "Weekly shop", participants: ["Alex"] });
        expect(result["transaction"]).toMatchObject({ category: "Groceries", note: "Weekly shop", participants: ["Alex Chen"] });
        const untagged = await tools.run("list_transactions", { untagged_only: true });
        expect(untagged["count"]).toBe(1);
        await undo(result);
        expect(FinanceModel.transaction(repository.current, "groceries")).toMatchObject({ category_id: null, note: "", list_participants: [] });
        await expect(tools.run("update_transaction", { id: "groceries", category: "Yachts" })).rejects.toThrow(/add_category/);
    });

    it("previews a deletion, deletes and restores", async () => {
        expect(tools.preview("delete_transaction", { ids: ["lunch", "groceries"] }).summary).toBe("Delete 2 transactions.");
        expect(tools.preview("delete_account", { account: "Everyday" }).summary).toBe("Delete Everyday •••• 2137 and its 1 card, with 5 transactions.");
        const deleted = await tools.run("delete_transaction", { id: "lunch" });
        expect(FinanceModel.transaction(repository.current, "lunch")).toBeUndefined();
        await undo(deleted);
        expect(FinanceModel.transaction(repository.current, "lunch")).toBeDefined();
    });

    it("summarises a month beside the one before", async () => {
        const result = await tools.run("spending_summary", { period: "month", date: "2026-11-15" });
        expect(result).toMatchObject({ currency: "SGD", spent: 0, income: 3000, previous: { spent: 0 } });
        const december = await tools.run("spending_summary", {});
        expect(records(december["by_category"]).map((share) => share["category"])).toEqual([null, "Dining", "Shopping"]);
        expect(records(december["top_merchants"])[0]).toMatchObject({ merchant: "FreshMart" });
    });

    it("plans the mail read and marks it done", async () => {
        const plan = await tools.run("fetch_plan", {});
        expect(records(plan["accounts"]).map((item) => item["account_id"])).toEqual(["everyday", "kite"]);
        expect(JSON.stringify(plan)).not.toContain("4000 1234");
        await tools.run("mark_fetched", { account: "kite", through: "2026-12-03T09:12" });
        expect(FinanceModel.account(repository.current, "kite")?.fetch.last_message_at).toBe("2026-12-03T09:12:00+08:00");
    });

    it("names the accounts when one cannot be found", async () => {
        await expect(tools.run("add_transaction", { account: "Piggy", amount: 3 })).rejects.toThrow(FinanceError);
        await expect(tools.run("add_transaction", { account: "Piggy", amount: 3 })).rejects.toThrow(/Everyday \(everyday\)/);
    });
});
