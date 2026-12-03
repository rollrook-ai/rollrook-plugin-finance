import { Wire } from "@rollrook-ai/sdk";
import type { JsonValue } from "@rollrook-ai/sdk";
import { FinanceError } from "./finance-error.js";
import type {
    Account,
    AccountChanges,
    AccountKind,
    CardDetails,
    CardNetwork,
    CardType,
    Category,
    FinanceDocument,
    FinanceOp,
    Participant,
    Transaction,
    TransactionChanges,
    TransactionKind,
    TransactionSource,
    TrashEntry,
} from "./finance-model.js";
import { FinanceModel } from "./finance-model.js";

/**
 * Reads the finance document and its changes from JSON, from the file or
 * from another page, checking each field; and writes them as JSON.
 */
export class FinanceCodec {
    static readonly LIST_SOURCES: readonly TransactionSource[] = ["manual", "mail", "assistant"];

    static readonly LIST_CARD_TYPES: readonly CardType[] = ["credit", "debit"];

    /**
     * @param value - any of the plugin's records
     * @returns it as a JSON value, for the file or a broadcast
     */
    static json(value: unknown): JsonValue {
        const copy: unknown = JSON.parse(JSON.stringify(value ?? null));
        if (!Wire.is_json(copy)) {
            throw new FinanceError("the value is not JSON");
        }
        return copy;
    }

    /**
     * @param raw - a parsed `finance.json`
     * @returns the document
     * @throws FinanceError when it is not one
     */
    static document(raw: unknown): FinanceDocument {
        const record = FinanceCodec.record(raw, "the finance document");
        return {
            version: FinanceCodec.number(record, "version"),
            revision: FinanceCodec.number(record, "revision"),
            list_accounts: FinanceCodec.list(record, "list_accounts").map((item: unknown) => FinanceCodec.account(item)),
            list_transactions: FinanceCodec.list(record, "list_transactions").map((item: unknown) => FinanceCodec.transaction(item)),
            list_categories: FinanceCodec.list(record, "list_categories").map((item: unknown) => FinanceCodec.category(item)),
            list_trash: FinanceCodec.list(record, "list_trash").map((item: unknown) => FinanceCodec.trash_entry(item)),
        };
    }

    /**
     * @param raw - a change sent by a view
     * @returns the change
     * @throws FinanceError when it is not one
     */
    static op(raw: unknown): FinanceOp {
        const record = FinanceCodec.record(raw, "a change");
        switch (record["kind"]) {
            case "add_account":
                return { kind: "add_account", account: FinanceCodec.account(record["account"]) };
            case "update_account":
                return { kind: "update_account", id: FinanceCodec.string(record, "id"), changes: FinanceCodec.account_changes(record["changes"]) };
            case "delete_account":
                return { kind: "delete_account", id: FinanceCodec.string(record, "id"), trash_id: FinanceCodec.string(record, "trash_id") };
            case "add_transactions":
                return {
                    kind: "add_transactions",
                    list_transactions: FinanceCodec.list(record, "list_transactions").map((item: unknown) => FinanceCodec.transaction(item)),
                };
            case "update_transaction":
                return { kind: "update_transaction", id: FinanceCodec.string(record, "id"), changes: FinanceCodec.transaction_changes(record["changes"]) };
            case "delete_transactions":
                return { kind: "delete_transactions", list_ids: FinanceCodec.strings(record, "list_ids"), trash_id: FinanceCodec.string(record, "trash_id") };
            case "restore":
                return { kind: "restore", trash_id: FinanceCodec.string(record, "trash_id") };
            case "add_category":
                return { kind: "add_category", category: FinanceCodec.category(record["category"]) };
            case "update_category": {
                const op: FinanceOp = { kind: "update_category", id: FinanceCodec.string(record, "id") };
                if (typeof record["name"] === "string") {
                    op.name = record["name"];
                }
                if (typeof record["color"] === "string") {
                    op.color = record["color"];
                }
                return op;
            }
            case "delete_category":
                return { kind: "delete_category", id: FinanceCodec.string(record, "id") };
            case "mark_fetched":
                return {
                    kind: "mark_fetched",
                    account_id: FinanceCodec.string(record, "account_id"),
                    through: FinanceCodec.nullable_string(record, "through"),
                    run_at: FinanceCodec.string(record, "run_at"),
                };
            default:
                throw new FinanceError(`${String(record["kind"])} is not a change`);
        }
    }

    /**
     * @param raw - an account
     * @returns the account
     */
    static account(raw: unknown): Account {
        const record = FinanceCodec.record(raw, "an account");
        const fetch = FinanceCodec.record(record["fetch"] ?? {}, "an account's fetch");
        return {
            id: FinanceCodec.string(record, "id"),
            kind: FinanceCodec.one_of(record, "kind", FinanceModel.LIST_ACCOUNT_KINDS),
            name: FinanceCodec.string(record, "name"),
            institution: FinanceCodec.string(record, "institution", ""),
            number: FinanceCodec.string(record, "number", ""),
            currency: FinanceCodec.string(record, "currency"),
            opening_balance: FinanceCodec.number(record, "opening_balance"),
            opening_date: FinanceCodec.string(record, "opening_date"),
            parent_id: FinanceCodec.nullable_string(record, "parent_id"),
            card: record["card"] === null || record["card"] === undefined ? null : FinanceCodec.card(record["card"]),
            list_mail_senders: FinanceCodec.strings(record, "list_mail_senders"),
            fetch: {
                last_message_at: FinanceCodec.nullable_string(fetch, "last_message_at"),
                last_run_at: FinanceCodec.nullable_string(fetch, "last_run_at"),
            },
            is_archived: record["is_archived"] === true,
        };
    }

    /**
     * @param raw - a transaction
     * @returns the transaction
     */
    static transaction(raw: unknown): Transaction {
        const record = FinanceCodec.record(raw, "a transaction");
        return {
            id: FinanceCodec.string(record, "id"),
            account_id: FinanceCodec.string(record, "account_id"),
            kind: FinanceCodec.one_of(record, "kind", FinanceModel.LIST_TRANSACTION_KINDS),
            amount: FinanceCodec.number(record, "amount"),
            occurred_at: FinanceCodec.string(record, "occurred_at"),
            has_time: record["has_time"] !== false,
            merchant: FinanceCodec.string(record, "merchant", ""),
            note: FinanceCodec.string(record, "note", ""),
            category_id: FinanceCodec.nullable_string(record, "category_id"),
            list_participants: FinanceCodec.participants(record["list_participants"] ?? []),
            counter_account_id: FinanceCodec.nullable_string(record, "counter_account_id"),
            counter_amount: typeof record["counter_amount"] === "number" ? record["counter_amount"] : null,
            source: FinanceCodec.one_of(record, "source", FinanceCodec.LIST_SOURCES),
            message_id: FinanceCodec.nullable_string(record, "message_id"),
            created_at: FinanceCodec.string(record, "created_at"),
            updated_at: FinanceCodec.string(record, "updated_at"),
        };
    }

    /**
     * @param raw - a category
     * @returns the category
     */
    static category(raw: unknown): Category {
        const record = FinanceCodec.record(raw, "a category");
        return {
            id: FinanceCodec.string(record, "id"),
            name: FinanceCodec.string(record, "name"),
            color: FinanceCodec.string(record, "color"),
        };
    }

    /**
     * @param raw - a list of participants
     * @returns the participants
     */
    static participants(raw: unknown): Participant[] {
        if (!Array.isArray(raw)) {
            throw new FinanceError("participants are a list");
        }
        return raw.map((item: unknown) => {
            const record = FinanceCodec.record(item, "a participant");
            return { person_id: FinanceCodec.nullable_string(record, "person_id"), name: FinanceCodec.string(record, "name") };
        });
    }

    private static card(raw: unknown): CardDetails {
        const record = FinanceCodec.record(raw, "a card");
        return {
            network: FinanceCodec.one_of<CardNetwork>(record, "network", FinanceModel.LIST_CARD_NETWORKS),
            card_type: FinanceCodec.one_of<CardType>(record, "card_type", FinanceCodec.LIST_CARD_TYPES),
            credit_limit: FinanceCodec.nullable_number(record, "credit_limit"),
            statement_day: FinanceCodec.nullable_number(record, "statement_day"),
            due_day: FinanceCodec.nullable_number(record, "due_day"),
        };
    }

    private static trash_entry(raw: unknown): TrashEntry {
        const record = FinanceCodec.record(raw, "a deletion");
        return {
            id: FinanceCodec.string(record, "id"),
            deleted_at: FinanceCodec.string(record, "deleted_at"),
            list_accounts: FinanceCodec.list(record, "list_accounts").map((item: unknown) => FinanceCodec.account(item)),
            list_transactions: FinanceCodec.list(record, "list_transactions").map((item: unknown) => FinanceCodec.transaction(item)),
        };
    }

    private static account_changes(raw: unknown): AccountChanges {
        const record = FinanceCodec.record(raw, "an account's changes");
        const changes: AccountChanges = {};
        if (record["kind"] !== undefined) {
            changes.kind = FinanceCodec.one_of<AccountKind>(record, "kind", FinanceModel.LIST_ACCOUNT_KINDS);
        }
        for (const key of ["name", "institution", "number", "currency", "opening_date"] as const) {
            if (record[key] !== undefined) {
                changes[key] = FinanceCodec.string(record, key);
            }
        }
        if (record["opening_balance"] !== undefined) {
            changes.opening_balance = FinanceCodec.number(record, "opening_balance");
        }
        if (record["parent_id"] !== undefined) {
            changes.parent_id = FinanceCodec.nullable_string(record, "parent_id");
        }
        if (record["card"] !== undefined) {
            changes.card = record["card"] === null ? null : FinanceCodec.card(record["card"]);
        }
        if (record["list_mail_senders"] !== undefined) {
            changes.list_mail_senders = FinanceCodec.strings(record, "list_mail_senders");
        }
        if (record["is_archived"] !== undefined) {
            changes.is_archived = record["is_archived"] === true;
        }
        return changes;
    }

    private static transaction_changes(raw: unknown): TransactionChanges {
        const record = FinanceCodec.record(raw, "a transaction's changes");
        const changes: TransactionChanges = {};
        if (record["kind"] !== undefined) {
            changes.kind = FinanceCodec.one_of<TransactionKind>(record, "kind", FinanceModel.LIST_TRANSACTION_KINDS);
        }
        for (const key of ["account_id", "occurred_at", "merchant", "note"] as const) {
            if (record[key] !== undefined) {
                changes[key] = FinanceCodec.string(record, key);
            }
        }
        if (record["amount"] !== undefined) {
            changes.amount = FinanceCodec.number(record, "amount");
        }
        if (record["has_time"] !== undefined) {
            changes.has_time = record["has_time"] === true;
        }
        for (const key of ["category_id", "counter_account_id"] as const) {
            if (record[key] !== undefined) {
                changes[key] = FinanceCodec.nullable_string(record, key);
            }
        }
        if (record["counter_amount"] !== undefined) {
            changes.counter_amount = FinanceCodec.nullable_number(record, "counter_amount");
        }
        if (record["list_participants"] !== undefined) {
            changes.list_participants = FinanceCodec.participants(record["list_participants"]);
        }
        return changes;
    }

    private static record(raw: unknown, what: string): Record<string, unknown> {
        if (!Wire.is_record(raw)) {
            throw new FinanceError(`${what} is not an object`);
        }
        return raw;
    }

    private static list(record: Record<string, unknown>, key: string): unknown[] {
        const value = record[key] ?? [];
        if (!Array.isArray(value)) {
            throw new FinanceError(`${key} is not a list`);
        }
        return value;
    }

    private static string(record: Record<string, unknown>, key: string, fallback?: string): string {
        const value = record[key];
        if (typeof value === "string") {
            return value;
        }
        if (fallback !== undefined && (value === undefined || value === null)) {
            return fallback;
        }
        throw new FinanceError(`${key} is not text`);
    }

    private static nullable_string(record: Record<string, unknown>, key: string): string | null {
        const value = record[key];
        if (value === null || value === undefined) {
            return null;
        }
        if (typeof value !== "string") {
            throw new FinanceError(`${key} is not text`);
        }
        return value;
    }

    private static strings(record: Record<string, unknown>, key: string): string[] {
        return FinanceCodec.list(record, key).filter((item: unknown): item is string => typeof item === "string");
    }

    private static number(record: Record<string, unknown>, key: string): number {
        const value = record[key];
        if (typeof value !== "number" || !Number.isFinite(value)) {
            throw new FinanceError(`${key} is not a number`);
        }
        return value;
    }

    private static nullable_number(record: Record<string, unknown>, key: string): number | null {
        const value = record[key];
        if (value === null || value === undefined) {
            return null;
        }
        return FinanceCodec.number(record, key);
    }

    private static one_of<T extends string>(record: Record<string, unknown>, key: string, list_allowed: readonly T[]): T {
        const value = record[key];
        const found = list_allowed.find((allowed: T) => allowed === value);
        if (found === undefined) {
            throw new FinanceError(`${key} is not one of ${list_allowed.join(", ")}`);
        }
        return found;
    }
}
