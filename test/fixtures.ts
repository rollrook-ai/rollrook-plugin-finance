import type { Account, FinanceDocument, FinanceOp, Transaction } from "../src/finance-model.js";
import { FinanceModel } from "../src/finance-model.js";

/** A moment in Singapore, where the tests run: Thursday, December 3, 2026, 10:00. */
export const NOW = new Date("2026-12-03T10:00:00+08:00");

/**
 * @param list_ops - changes to apply to a new document, in order
 * @returns the document they make
 */
export function build(list_ops: FinanceOp[]): FinanceDocument {
    return list_ops.reduce((document: FinanceDocument, op: FinanceOp) => FinanceModel.apply(document, op, NOW), FinanceModel.initial());
}

/**
 * @param id - the account's id
 * @param fields - the rest of it
 * @returns an account made up for the tests
 */
export function account(id: string, fields: Partial<Account> = {}): Account {
    return {
        id,
        kind: "bank",
        name: id,
        institution: "Test Bank",
        number: "000-11112222",
        currency: "SGD",
        opening_balance: 0,
        opening_date: "2026-11-01",
        parent_id: null,
        card: null,
        list_mail_senders: [],
        fetch: { last_message_at: null, last_run_at: null },
        is_archived: false,
        ...fields,
    };
}

/**
 * @param id - the transaction's id
 * @param fields - the rest of it
 * @returns a transaction made up for the tests
 */
export function transaction(id: string, fields: Partial<Transaction> = {}): Transaction {
    return {
        id,
        account_id: "everyday",
        kind: "expense",
        amount: -10,
        occurred_at: "2026-12-02T12:30:00+08:00",
        has_time: true,
        merchant: "Kopi Corner",
        note: "",
        category_id: null,
        list_participants: [],
        counter_account_id: null,
        counter_amount: null,
        source: "manual",
        message_id: null,
        created_at: "2026-12-02T12:30:00+08:00",
        updated_at: "2026-12-02T12:30:00+08:00",
        ...fields,
    };
}

/** A bank account with 1000, a credit card under it owing 200, a wallet, and a few transactions. */
export function sample(): FinanceDocument {
    return build([
        { kind: "add_account", account: account("everyday", { name: "Everyday", number: "201-48213-7", opening_balance: 1000, list_mail_senders: ["Alerts@HarborBank.example"] }) },
        {
            kind: "add_account",
            account: account("visa", {
                kind: "card",
                name: "Rewards Visa",
                number: "4000 1234 5678 9010",
                opening_balance: -200,
                parent_id: "everyday",
                card: { network: "visa", card_type: "credit", credit_limit: 5000, statement_day: 18, due_day: 8 },
            }),
        },
        { kind: "add_account", account: account("kite", { kind: "wallet", name: "Kite Pay", number: "KP-71-4471", list_mail_senders: ["receipts@kitepay.example"] }) },
        {
            kind: "add_transactions",
            list_transactions: [
                transaction("lunch", { account_id: "visa", amount: -12.5, category_id: "category-dining", occurred_at: "2026-12-02T12:30:00+08:00" }),
                transaction("groceries", { account_id: "everyday", amount: -84.2, merchant: "FreshMart", occurred_at: "2026-12-01T17:00:00+08:00" }),
                transaction("salary", { account_id: "everyday", kind: "income", amount: 3000, merchant: "Acme", category_id: "category-income", occurred_at: "2026-11-25T09:00:00+08:00" }),
                transaction("pay-card", { account_id: "everyday", kind: "transfer", amount: -150, merchant: "Card payment", counter_account_id: "visa", occurred_at: "2026-11-28T10:00:00+08:00" }),
                transaction("refund", { account_id: "visa", kind: "refund", amount: 20, merchant: "Thread House", category_id: "category-shopping", occurred_at: "2026-12-02T15:00:00+08:00" }),
                transaction("fix", { account_id: "kite", kind: "correction", amount: 3.4, merchant: "", occurred_at: "2026-11-20T20:00:00+08:00" }),
            ],
        },
    ]);
}
