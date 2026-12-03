import type { Account, FinanceDocument, Participant, Transaction, TransactionKind } from "./finance-model.js";
import { FinanceModel } from "./finance-model.js";
import { FinanceTime } from "./finance-time.js";

/**
 * Made-up accounts and three months of made-up spending for the mock host
 * and the screenshots: invented banks, wallets, numbers and shops, and the
 * mock's own people. Loaded only in development.
 */
export class DemoData {
    static readonly DAYS = 95;

    static readonly SEED = 20261203;

    private static readonly LIST_DINING = ["Kopi Corner", "Noodle House", "Lumen Café", "Banyan Bistro", "Tide Ramen", "Hawker Lane 14"];

    private static readonly LIST_TRANSPORT = ["MetroLine", "RideNow", "MetroLine", "CityCab"];

    private static readonly LIST_GROCERIES = ["FreshMart", "GreenGrocer", "Daily Basket"];

    private static readonly LIST_SHOPPING = ["Nimbus Store", "Paper & Co", "Orbit Electronics", "Thread House"];

    /**
     * @param now - the current moment; the history ends here
     * @returns a document full of made-up data
     */
    static document(now: Date): FinanceDocument {
        const document = FinanceModel.initial();
        const opening = FinanceTime.date_key(FinanceTime.add_days(now, -DemoData.DAYS));
        document.list_accounts = [
            DemoData.account("demo-everyday", "bank", "Everyday", "Harbor Bank", "201-48213-7", "SGD", 8420, opening, null, ["alerts@harborbank.example"]),
            {
                ...DemoData.account("demo-rewards", "card", "Rewards Visa", "Harbor Bank", "4000 1234 5678 9010", "SGD", -1240.5, opening, "demo-everyday", ["cards@harborbank.example"]),
                card: { network: "visa", card_type: "credit", credit_limit: 12000, statement_day: 18, due_day: 8 },
            },
            {
                ...DemoData.account("demo-debit", "card", "Debit Mastercard", "Harbor Bank", "5555 0000 1111 2233", "SGD", 0, opening, "demo-everyday", []),
                card: { network: "mastercard", card_type: "debit", credit_limit: null, statement_day: null, due_day: null },
            },
            DemoData.account("demo-savings", "bank", "Savings", "Lumen Bank", "88-0021-4410", "SGD", 24000, opening, null, ["notify@lumenbank.example"]),
            DemoData.account("demo-kite", "wallet", "Kite Pay", "Kite Pay", "KP-71-4471", "SGD", 86.2, opening, null, ["receipts@kitepay.example"]),
            DemoData.account("demo-usd", "bank", "Travel USD", "Northwind Bank", "0099-551-208", "USD", 3150, opening, null, []),
            DemoData.account("demo-sparrow", "wallet", "Sparrow Wallet", "Sparrow", "sparrow-3390", "USD", 214.75, opening, null, []),
        ];
        const random = DemoData.random(DemoData.SEED);
        const pick = (list_items: readonly string[]): string => list_items[Math.floor(random() * list_items.length)] ?? "";
        const alex: Participant = { person_id: "mock-person-1", name: "Alex Chen" };
        const mei: Participant = { person_id: "mock-person-2", name: "Mei Lin" };
        const list_transactions: Transaction[] = [];
        const add = (
            account_id: string,
            kind: TransactionKind,
            amount: number,
            when: Date,
            merchant: string,
            category: string | null,
            options: { note?: string; list_participants?: Participant[]; counter?: string; source?: Transaction["source"] } = {},
        ): void => {
            const iso = FinanceTime.iso(when);
            list_transactions.push({
                id: `demo-${list_transactions.length + 1}`,
                account_id,
                kind,
                amount: FinanceModel.signed_amount(kind, amount, "SGD"),
                occurred_at: iso,
                has_time: true,
                merchant,
                note: options.note ?? "",
                category_id: category === null ? null : FinanceModel.find_category(document, category)?.id ?? null,
                list_participants: options.list_participants ?? [],
                counter_account_id: options.counter ?? null,
                counter_amount: options.counter === undefined ? null : Math.abs(amount),
                source: options.source ?? "mail",
                message_id: options.source === "manual" ? null : String(40_000 + list_transactions.length),
                created_at: iso,
                updated_at: iso,
            });
        };
        for (let back = DemoData.DAYS - 1; back >= 0; back -= 1) {
            const day = FinanceTime.add_days(new Date(now.getFullYear(), now.getMonth(), now.getDate()), -back);
            const at = (hour: number, minute: number): Date => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
            if (at(8, 0) > now) {
                continue;
            }
            const weekend = day.getDay() === 0 || day.getDay() === 6;
            add("demo-rewards", "expense", 4.2 + Math.round(random() * 6 * 10) / 10, at(8, 12 + Math.floor(random() * 30)), "Kopi Corner", "Dining");
            add(random() > 0.5 ? "demo-kite" : "demo-debit", "expense", 1.6 + Math.round(random() * 22) / 10, at(8, 40), pick(DemoData.LIST_TRANSPORT), "Transport");
            if (random() > 0.35 && at(12, 30) <= now) {
                add("demo-rewards", "expense", 9 + Math.round(random() * 1600) / 100, at(12, 20 + Math.floor(random() * 30)), pick(DemoData.LIST_DINING), "Dining");
            }
            if ((weekend || random() > 0.8) && at(19, 30) <= now) {
                const is_shared = random() > 0.5;
                add("demo-rewards", "expense", 38 + Math.round(random() * 9000) / 100, at(19, 15 + Math.floor(random() * 40)), pick(DemoData.LIST_DINING), "Dining", is_shared
                    ? { list_participants: random() > 0.5 ? [alex] : [alex, mei], note: "Dinner, split later" }
                    : {});
            }
            if ((day.getDay() === 6 || random() > 0.88) && at(17, 0) <= now) {
                add("demo-debit", "expense", 42 + Math.round(random() * 9000) / 100, at(16, 30 + Math.floor(random() * 25)), pick(DemoData.LIST_GROCERIES), "Groceries");
            }
            if (random() > 0.86 && at(15, 0) <= now) {
                add("demo-rewards", "expense", 25 + Math.round(random() * 24000) / 100, at(14, 10 + Math.floor(random() * 40)), pick(DemoData.LIST_SHOPPING), "Shopping");
            }
            if (day.getDate() === 1) {
                add("demo-everyday", "expense", 2800, at(9, 0), "Lakeside Residences", "Housing", { note: "Rent" });
                add("demo-everyday", "transfer", 1000, at(9, 5), "Lumen Bank", "Transfer", { counter: "demo-savings", note: "Monthly saving" });
            }
            if (day.getDate() === 3) {
                add("demo-rewards", "expense", 28, at(6, 0), "CodeAgent Pro", "Token subscription");
                add("demo-rewards", "expense", 14.9, at(6, 2), "Prompt Cloud", "Token subscription");
            }
            if (day.getDate() === 6) {
                add("demo-everyday", "expense", 186.4, at(10, 15), "City Power & Water", "Housing", { note: "Utilities" });
            }
            if (day.getDate() === 10) {
                add("demo-everyday", "transfer", 1850 + Math.round(random() * 60000) / 100, at(11, 0), "Rewards Visa payment", "Transfer", { counter: "demo-rewards" });
                add("demo-savings", "expense", 1500, at(11, 30), "Northstar Index Fund", "Investment", { note: "Monthly index fund" });
            }
            if (day.getDate() === 15 && day.getMonth() % 3 === 0) {
                add("demo-everyday", "expense", 640, at(10, 0), "Revenue Authority", "Tax", { note: "Income tax instalment" });
            }
            if (day.getDate() === 25) {
                add("demo-everyday", "income", 7800, at(9, 0), "Acme Labs Pte", "Income", { note: "Salary" });
            }
            if (day.getDate() % 9 === 4) {
                add("demo-everyday", "transfer", 50, at(13, 0), "Kite Pay top-up", "Transfer", { counter: "demo-kite" });
            }
        }
        const refund_day = FinanceTime.add_days(now, -12);
        add("demo-rewards", "refund", 59.9, new Date(refund_day.getFullYear(), refund_day.getMonth(), refund_day.getDate(), 11, 4), "Thread House", "Shopping", { note: "Returned a jacket" });
        const list_recent = list_transactions
            .filter((transaction: Transaction) => transaction.kind === "expense")
            .slice(-24);
        for (const [index, transaction] of list_recent.entries()) {
            if (index % 4 === 1) {
                transaction.category_id = null;
                transaction.note = "";
            }
        }
        const usd_day = FinanceTime.add_days(now, -20);
        list_transactions.push(
            ...[
                { id: "demo-usd-1", merchant: "Skyport Hotel", amount: 412.6, back: 0 },
                { id: "demo-usd-2", merchant: "Harbor Diner", amount: 38.4, back: 1 },
                { id: "demo-usd-3", merchant: "Transit Card", amount: 25, back: 1 },
            ].map((item) => {
                const when = FinanceTime.iso(FinanceTime.add_days(new Date(usd_day.getFullYear(), usd_day.getMonth(), usd_day.getDate(), 18, 20), item.back));
                return {
                    id: item.id,
                    account_id: item.id === "demo-usd-2" ? "demo-sparrow" : "demo-usd",
                    kind: "expense" as const,
                    amount: -item.amount,
                    occurred_at: when,
                    has_time: true,
                    merchant: item.merchant,
                    note: "",
                    category_id: FinanceModel.find_category(document, item.id === "demo-usd-1" ? "Housing" : item.id === "demo-usd-2" ? "Dining" : "Transport")?.id ?? null,
                    list_participants: [],
                    counter_account_id: null,
                    counter_amount: null,
                    source: "manual" as const,
                    message_id: null,
                    created_at: when,
                    updated_at: when,
                };
            }),
        );
        const correction_day = FinanceTime.add_days(now, -40);
        add("demo-kite", "correction", 3.4, new Date(correction_day.getFullYear(), correction_day.getMonth(), correction_day.getDate(), 20, 0), "", null, { note: "Matched the app's balance", source: "manual" });
        document.list_transactions = list_transactions;
        document.list_accounts = document.list_accounts.map((account: Account) => ({
            ...account,
            fetch: account.list_mail_senders.length === 0
                ? account.fetch
                : { last_message_at: FinanceTime.iso(FinanceTime.add_days(now, -0.2)), last_run_at: FinanceTime.iso(new Date(now.getTime() - 3 * FinanceTime.HOUR_MS)) },
        }));
        document.revision = 1;
        return document;
    }

    private static account(
        id: string,
        kind: Account["kind"],
        name: string,
        institution: string,
        number: string,
        currency: string,
        opening_balance: number,
        opening_date: string,
        parent_id: string | null,
        list_mail_senders: string[],
    ): Account {
        return {
            id,
            kind,
            name,
            institution,
            number,
            currency,
            opening_balance,
            opening_date,
            parent_id,
            card: null,
            list_mail_senders,
            fetch: { last_message_at: null, last_run_at: null },
            is_archived: false,
        };
    }

    private static random(seed: number): () => number {
        let state = seed >>> 0;
        return () => {
            state = (state + 0x6d2b79f5) >>> 0;
            let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
            mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
            return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
        };
    }
}
