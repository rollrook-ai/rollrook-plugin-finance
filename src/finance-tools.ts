import { InvalidParamsError } from "@rollrook-ai/sdk";
import type { JsonObject, JsonValue, Person, ToolPreview, ToolResult } from "@rollrook-ai/sdk";
import { FinanceCodec } from "./finance-codec.js";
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
} from "./finance-model.js";
import { FinanceModel } from "./finance-model.js";
import type { CategoryShare, RangeTotals } from "./finance-stats.js";
import { FinanceStats } from "./finance-stats.js";
import type { PeriodUnit } from "./finance-time.js";
import { FinanceTime } from "./finance-time.js";
import { MailFetch } from "./mail-fetch.js";
import { Money } from "./money.js";

/** What the tools read and change: the background view's store. */
export interface FinanceRepository {
    /** The current document. */
    document(): FinanceDocument;
    /** Apply a change, keep it and tell the views. */
    apply(op: FinanceOp): Promise<FinanceDocument>;
    /** The current moment. */
    now(): Date;
    /** The people the user set down, or none when RollRook does not share them. */
    people(): Promise<Person[]>;
}

/**
 * The tools RollRook's assistant uses on the user's money, as the manifest
 * declares them under `contributes.raven.tools`. Account numbers only ever
 * leave masked. Each change returns what it changed and an `undo`;
 * deletions are previewed for the user's approval first and go to the trash.
 */
export class FinanceTools {
    /** The tools that ask the user before they run. */
    static readonly LIST_CONFIRMED_TOOLS = ["delete_account", "delete_transaction"];

    /** Every tool, as the manifest names them. */
    static readonly LIST_TOOLS = [
        "list_accounts",
        "add_account",
        "update_account",
        "adjust_balance",
        "delete_account",
        "list_transactions",
        "add_transaction",
        "record_transactions",
        "update_transaction",
        "delete_transaction",
        "restore_deleted",
        "list_categories",
        "add_category",
        "spending_summary",
        "fetch_plan",
        "mark_fetched",
    ];

    static readonly LIST_DEFAULT_LIMIT = 100;

    static readonly LIST_MAX_LIMIT = 500;

    static readonly TOP_MERCHANT_COUNT = 8;

    private readonly repository: FinanceRepository;

    /**
     * @param repository - the store the tools act on
     */
    constructor(repository: FinanceRepository) {
        this.repository = repository;
    }

    /**
     * Run a tool.
     *
     * @param name - the tool's name
     * @param input - its input
     * @returns what the assistant reads, with `undo` for a change
     * @throws InvalidParamsError for bad input, FinanceError when the change cannot be made
     */
    async run(name: string, input: JsonObject): Promise<ToolResult> {
        switch (name) {
            case "list_accounts":
                return this.list_accounts(input);
            case "add_account":
                return this.add_account(input);
            case "update_account":
                return this.update_account(input);
            case "adjust_balance":
                return this.adjust_balance(input);
            case "delete_account":
                return this.delete_account(input);
            case "list_transactions":
                return this.list_transactions(input);
            case "add_transaction":
                return this.add_transaction(input);
            case "record_transactions":
                return this.record_transactions(input);
            case "update_transaction":
                return this.update_transaction(input);
            case "delete_transaction":
                return this.delete_transaction(input);
            case "restore_deleted":
                return this.restore_deleted(input);
            case "list_categories":
                return this.list_categories();
            case "add_category":
                return this.add_category(input);
            case "spending_summary":
                return this.spending_summary(input);
            case "fetch_plan":
                return this.fetch_plan();
            case "mark_fetched":
                return this.mark_fetched(input);
            default:
                throw new InvalidParamsError(`there is no tool ${name}`);
        }
    }

    /**
     * Say what a deletion would remove, for the approval card.
     *
     * @param name - `delete_account` or `delete_transaction`
     * @param input - its input
     * @returns one line naming what goes
     */
    preview(name: string, input: JsonObject): ToolPreview {
        const document = this.repository.document();
        if (name === "delete_account") {
            const account = this.require_account(document, FinanceTools.string(input, "account"));
            const list_cards = FinanceModel.cards_of(document, account.id);
            const set_ids = new Set([account.id, ...list_cards.map((card: Account) => card.id)]);
            const count = document.list_transactions.filter((transaction: Transaction) => set_ids.has(transaction.account_id)).length;
            const cards = list_cards.length === 0 ? "" : ` and its ${FinanceTools.count_text(list_cards.length, "card")}`;
            return { summary: `Delete ${FinanceModel.account_label(account)}${cards}, with ${FinanceTools.count_text(count, "transaction")}.` };
        }
        if (name === "delete_transaction") {
            const list_transactions = this.transactions_to_delete(document, input);
            const first = list_transactions[0];
            if (list_transactions.length === 1 && first !== undefined) {
                return { summary: `Delete ${this.describe(document, first)}.` };
            }
            return { summary: `Delete ${FinanceTools.count_text(list_transactions.length, "transaction")}.` };
        }
        throw new InvalidParamsError(`${name} runs without a preview`);
    }

    private list_accounts(input: JsonObject): ToolResult {
        const document = this.repository.document();
        const is_including_archived = FinanceTools.optional_boolean(input, "include_archived") ?? false;
        const list_accounts = document.list_accounts.filter((account: Account) => is_including_archived || !account.is_archived);
        const map_totals: JsonObject = {};
        for (const currency of FinanceStats.currencies(document)) {
            map_totals[currency] = FinanceStats.total_balance(document, document.list_accounts.filter((account: Account) => account.currency === currency));
        }
        return {
            summary: `Looked at ${FinanceTools.count_text(list_accounts.length, "account")}`,
            ...this.clock(),
            accounts: list_accounts.map((account: Account) => this.account_view(document, account)),
            net_balance_by_currency: map_totals,
        };
    }

    private async add_account(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const kind = FinanceTools.account_kind(FinanceTools.string(input, "kind"));
        const currency = Money.currency(FinanceTools.string(input, "currency"));
        const parent_text = FinanceTools.optional_string(input, "parent_account");
        const parent = parent_text === undefined ? undefined : this.require_account(document, parent_text);
        const account: Account = {
            id: FinanceModel.new_id("account"),
            kind,
            name: FinanceTools.string(input, "name"),
            institution: FinanceTools.optional_string(input, "institution") ?? parent?.institution ?? "",
            number: FinanceTools.optional_string(input, "number") ?? "",
            currency,
            opening_balance: Money.parse(input["opening_balance"] ?? 0, currency),
            opening_date: FinanceTools.optional_date(input, "opening_date") ?? FinanceTime.date_key(this.repository.now()),
            parent_id: parent?.id ?? null,
            card: kind === "card" ? FinanceTools.card(input, null) : null,
            list_mail_senders: FinanceTools.strings(input, "mail_senders") ?? [],
            fetch: { last_message_at: null, last_run_at: null },
            is_archived: false,
        };
        const next = await this.repository.apply({ kind: "add_account", account });
        const added = this.require_account(next, account.id);
        return {
            summary: `Added ${FinanceModel.account_label(added)}`,
            account: this.account_view(next, added),
            undo: { tool: "delete_account", input: { account: added.id } },
        };
    }

    private async update_account(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const account = this.require_account(document, FinanceTools.string(input, "account"));
        const changes: AccountChanges = {};
        const undo_input: JsonObject = { account: account.id };
        for (const key of ["name", "institution", "number"] as const) {
            const value = FinanceTools.optional_string(input, key);
            if (value !== undefined) {
                changes[key] = value;
                undo_input[key] = account[key];
            }
        }
        const currency = FinanceTools.optional_string(input, "currency");
        if (currency !== undefined) {
            changes.currency = Money.currency(currency);
            undo_input["currency"] = account.currency;
        }
        if (input["opening_balance"] !== undefined) {
            changes.opening_balance = Money.parse(input["opening_balance"], changes.currency ?? account.currency);
            undo_input["opening_balance"] = account.opening_balance;
        }
        const opening_date = FinanceTools.optional_date(input, "opening_date");
        if (opening_date !== undefined) {
            changes.opening_date = opening_date;
            undo_input["opening_date"] = account.opening_date;
        }
        if (input["parent_account"] !== undefined) {
            const parent_text = input["parent_account"];
            changes.parent_id = parent_text === null ? null : this.require_account(document, FinanceTools.string(input, "parent_account")).id;
            undo_input["parent_account"] = account.parent_id;
        }
        const list_senders = FinanceTools.strings(input, "mail_senders");
        if (list_senders !== undefined) {
            changes.list_mail_senders = list_senders;
            undo_input["mail_senders"] = account.list_mail_senders;
        }
        const is_archived = FinanceTools.optional_boolean(input, "archived");
        if (is_archived !== undefined) {
            changes.is_archived = is_archived;
            undo_input["archived"] = account.is_archived;
        }
        if (account.kind === "card" && ["network", "card_type", "credit_limit", "statement_day", "due_day"].some((key: string) => input[key] !== undefined)) {
            changes.card = FinanceTools.card(input, account.card);
            for (const [key, value] of Object.entries(account.card ?? {})) {
                undo_input[key] = value;
            }
        }
        if (Object.keys(changes).length === 0) {
            throw new InvalidParamsError("name something to change");
        }
        const next = await this.repository.apply({ kind: "update_account", id: account.id, changes });
        const updated = this.require_account(next, account.id);
        return {
            summary: `Updated ${FinanceModel.account_label(updated)}`,
            account: this.account_view(next, updated),
            undo: { tool: "update_account", input: undo_input },
        };
    }

    private async adjust_balance(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const account = this.require_account(document, FinanceTools.string(input, "account"));
        const at_text = FinanceTools.optional_string(input, "at");
        const at = at_text === undefined ? { date: this.repository.now(), has_time: true } : FinanceTime.read(at_text);
        const before = FinanceModel.balance(document, account, at.date);
        let change: number;
        if (input["balance"] !== undefined) {
            change = Money.round(Money.parse(input["balance"], account.currency) - before, account.currency);
        } else if (input["change"] !== undefined) {
            change = Money.parse(input["change"], account.currency);
        } else {
            throw new InvalidParamsError("give the balance it should be, or the change");
        }
        if (change === 0) {
            return { summary: `${account.name} is at ${Money.format(before, account.currency)} already`, balance: before, changed: false };
        }
        const now_text = FinanceTime.iso(this.repository.now());
        const transaction: Transaction = {
            id: FinanceModel.new_id("transaction"),
            account_id: account.id,
            kind: "correction",
            amount: change,
            occurred_at: FinanceTime.iso(at.date),
            has_time: at.has_time,
            merchant: "",
            note: FinanceTools.optional_string(input, "note") ?? "",
            category_id: null,
            list_participants: [],
            counter_account_id: null,
            counter_amount: null,
            source: "assistant",
            message_id: null,
            created_at: now_text,
            updated_at: now_text,
        };
        const next = await this.repository.apply({ kind: "add_transactions", list_transactions: [transaction] });
        const balance = FinanceModel.balance(next, this.require_account(next, account.id));
        return {
            summary: `Corrected ${account.name} by ${Money.format(change, account.currency, { is_signed: true })} to ${Money.format(balance, account.currency)}`,
            correction: this.transaction_view(next, this.require_transaction(next, transaction.id)),
            balance,
            undo: { tool: "delete_transaction", input: { ids: [transaction.id] } },
        };
    }

    private async delete_account(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const account = this.require_account(document, FinanceTools.string(input, "account"));
        const trash_id = FinanceModel.new_id("trash");
        await this.repository.apply({ kind: "delete_account", id: account.id, trash_id });
        return {
            summary: `Deleted ${FinanceModel.account_label(account)}`,
            trash_id,
            undo: { tool: "restore_deleted", input: { trash_id } },
        };
    }

    private list_transactions(input: JsonObject): ToolResult {
        const document = this.repository.document();
        const account_text = FinanceTools.optional_string(input, "account");
        const account = account_text === undefined ? undefined : this.require_account(document, account_text);
        const category_text = FinanceTools.optional_string(input, "category");
        const category = category_text === undefined ? undefined : this.require_category(document, category_text);
        const kind_text = FinanceTools.optional_string(input, "kind");
        const kind = kind_text === undefined ? undefined : FinanceTools.transaction_kind(kind_text);
        const text = FinanceTools.optional_string(input, "text")?.toLocaleLowerCase();
        const is_untagged_only = FinanceTools.optional_boolean(input, "untagged_only") ?? false;
        const from = this.optional_range_start(input, "from");
        const to = this.optional_range_end(input, "to");
        const limit = Math.min(FinanceTools.optional_integer(input, "limit") ?? FinanceTools.LIST_DEFAULT_LIMIT, FinanceTools.LIST_MAX_LIMIT);
        const list_matches = document.list_transactions.filter((transaction: Transaction) => {
            const occurred = FinanceTime.parse(transaction.occurred_at);
            if (account !== undefined && transaction.account_id !== account.id && transaction.counter_account_id !== account.id) {
                return false;
            }
            if (category !== undefined && transaction.category_id !== category.id) {
                return false;
            }
            if (kind !== undefined && transaction.kind !== kind) {
                return false;
            }
            if (is_untagged_only && (transaction.category_id !== null || transaction.kind === "correction")) {
                return false;
            }
            if ((from !== undefined && occurred < from) || (to !== undefined && occurred >= to)) {
                return false;
            }
            if (text !== undefined) {
                const names = transaction.list_participants.map((participant: Participant) => participant.name).join(" ");
                if (!`${transaction.merchant}\n${transaction.note}\n${names}`.toLocaleLowerCase().includes(text)) {
                    return false;
                }
            }
            return true;
        });
        list_matches.sort((first: Transaction, second: Transaction) => FinanceTime.parse(second.occurred_at).getTime() - FinanceTime.parse(first.occurred_at).getTime());
        return {
            summary: `Found ${FinanceTools.count_text(list_matches.length, "transaction")}`,
            ...this.clock(),
            count: list_matches.length,
            is_truncated: list_matches.length > limit,
            transactions: list_matches.slice(0, limit).map((transaction: Transaction) => this.transaction_view(document, transaction)),
        };
    }

    private async add_transaction(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const account = this.require_account(document, FinanceTools.string(input, "account"));
        const transaction = await this.new_transaction(document, account, input, "assistant");
        const next = await this.repository.apply({ kind: "add_transactions", list_transactions: [transaction] });
        const added = this.require_transaction(next, transaction.id);
        return {
            summary: `Recorded ${this.describe(next, added)}`,
            transaction: this.transaction_view(next, added),
            balance: FinanceModel.balance(next, this.require_account(next, account.id)),
            undo: { tool: "delete_transaction", input: { ids: [added.id] } },
        };
    }

    private async record_transactions(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const account = this.require_account(document, FinanceTools.string(input, "account"));
        const raw_list = input["transactions"];
        if (!Array.isArray(raw_list) || raw_list.length === 0) {
            throw new InvalidParamsError("transactions is a list of at least one transaction");
        }
        const list_new: Transaction[] = [];
        const list_skipped: JsonObject[] = [];
        let working = document;
        for (const raw of raw_list) {
            if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
                throw new InvalidParamsError("each transaction is an object");
            }
            const transaction = await this.new_transaction(working, account, raw, "mail");
            const duplicate = FinanceModel.find_duplicate(working, transaction);
            if (duplicate !== undefined) {
                list_skipped.push({ merchant: transaction.merchant, amount: transaction.amount, recorded_as: duplicate.id });
                continue;
            }
            list_new.push(transaction);
            working = FinanceModel.apply(working, { kind: "add_transactions", list_transactions: [transaction] }, this.repository.now());
        }
        if (list_new.length === 0) {
            return {
                summary: `Nothing new for ${account.name}`,
                added: [],
                skipped: list_skipped,
            };
        }
        const next = await this.repository.apply({ kind: "add_transactions", list_transactions: list_new });
        const untagged = list_new.filter((transaction: Transaction) => transaction.category_id === null).length;
        return {
            summary: `Recorded ${FinanceTools.count_text(list_new.length, "transaction")} for ${account.name}`,
            added: list_new.map((transaction: Transaction) => this.transaction_view(next, this.require_transaction(next, transaction.id))),
            skipped: list_skipped,
            untagged_count: untagged,
            balance: FinanceModel.balance(next, this.require_account(next, account.id)),
            undo: { tool: "delete_transaction", input: { ids: list_new.map((transaction: Transaction) => transaction.id) } },
        };
    }

    private async update_transaction(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const transaction = this.require_transaction(document, FinanceTools.string(input, "id"));
        const changes: TransactionChanges = {};
        const undo_input: JsonObject = { id: transaction.id };
        const account_text = FinanceTools.optional_string(input, "account");
        const account = this.require_account(document, account_text ?? transaction.account_id);
        if (account_text !== undefined) {
            changes.account_id = account.id;
            undo_input["account"] = transaction.account_id;
        }
        const kind_text = FinanceTools.optional_string(input, "kind");
        if (kind_text !== undefined) {
            changes.kind = FinanceTools.transaction_kind(kind_text);
            undo_input["kind"] = transaction.kind;
        }
        if (input["amount"] !== undefined) {
            changes.amount = Money.parse(input["amount"], account.currency);
            undo_input["amount"] = Math.abs(transaction.amount);
        } else if (changes.kind !== undefined || changes.account_id !== undefined) {
            changes.amount = Math.abs(transaction.amount);
            undo_input["amount"] = Math.abs(transaction.amount);
        }
        const occurred_text = FinanceTools.optional_string(input, "occurred_at");
        if (occurred_text !== undefined) {
            const moment = FinanceTime.read(occurred_text);
            changes.occurred_at = FinanceTime.iso(moment.date);
            changes.has_time = moment.has_time;
            undo_input["occurred_at"] = transaction.occurred_at;
        }
        for (const key of ["merchant", "note"] as const) {
            const value = input[key];
            if (value !== undefined) {
                if (value !== null && typeof value !== "string") {
                    throw new InvalidParamsError(`${key} is text`);
                }
                changes[key] = value?.trim() ?? "";
                undo_input[key] = transaction[key];
            }
        }
        if (input["category"] !== undefined) {
            changes.category_id = input["category"] === null ? null : this.require_category(document, FinanceTools.string(input, "category")).id;
            undo_input["category"] = transaction.category_id;
        }
        if (input["participants"] !== undefined) {
            changes.list_participants = await this.participants(input["participants"]);
            undo_input["participants"] = transaction.list_participants.map((participant: Participant) => participant.person_id ?? participant.name);
        }
        if (input["to_account"] !== undefined) {
            changes.counter_account_id = input["to_account"] === null ? null : this.require_account(document, FinanceTools.string(input, "to_account")).id;
            undo_input["to_account"] = transaction.counter_account_id;
        }
        if (input["to_amount"] !== undefined) {
            const counter_id = changes.counter_account_id ?? transaction.counter_account_id;
            const counter = counter_id === null ? undefined : FinanceModel.account(document, counter_id);
            changes.counter_amount = input["to_amount"] === null ? null : Money.parse(input["to_amount"], counter?.currency ?? account.currency);
            undo_input["to_amount"] = transaction.counter_amount;
        }
        if (Object.keys(changes).length === 0) {
            throw new InvalidParamsError("name something to change");
        }
        const next = await this.repository.apply({ kind: "update_transaction", id: transaction.id, changes });
        const updated = this.require_transaction(next, transaction.id);
        return {
            summary: `Updated ${this.describe(next, updated)}`,
            transaction: this.transaction_view(next, updated),
            undo: { tool: "update_transaction", input: undo_input },
        };
    }

    private async delete_transaction(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const list_transactions = this.transactions_to_delete(document, input);
        const trash_id = FinanceModel.new_id("trash");
        await this.repository.apply({
            kind: "delete_transactions",
            list_ids: list_transactions.map((transaction: Transaction) => transaction.id),
            trash_id,
        });
        const first = list_transactions[0];
        return {
            summary: list_transactions.length === 1 && first !== undefined
                ? `Deleted ${this.describe(document, first)}`
                : `Deleted ${FinanceTools.count_text(list_transactions.length, "transaction")}`,
            trash_id,
            undo: { tool: "restore_deleted", input: { trash_id } },
        };
    }

    private async restore_deleted(input: JsonObject): Promise<ToolResult> {
        const trash_id = FinanceTools.string(input, "trash_id");
        const entry = this.repository.document().list_trash.find((kept) => kept.id === trash_id);
        await this.repository.apply({ kind: "restore", trash_id });
        const count = (entry?.list_accounts.length ?? 0) + (entry?.list_transactions.length ?? 0);
        return { summary: `Restored ${FinanceTools.count_text(count, "item")}` };
    }

    private list_categories(): ToolResult {
        const document = this.repository.document();
        return {
            summary: `Looked at ${FinanceTools.count_text(document.list_categories.length, "category", "categories")}`,
            categories: document.list_categories.map((category: Category) => ({
                id: category.id,
                name: category.name,
                count: document.list_transactions.filter((transaction: Transaction) => transaction.category_id === category.id).length,
            })),
            untagged_count: document.list_transactions.filter((transaction: Transaction) => transaction.category_id === null && transaction.kind !== "correction").length,
        };
    }

    private async add_category(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const category: Category = {
            id: FinanceModel.new_id("category"),
            name: FinanceTools.string(input, "name"),
            color: FinanceModel.next_color(document),
        };
        await this.repository.apply({ kind: "add_category", category });
        return { summary: `Added the category ${category.name.trim()}`, category: { id: category.id, name: category.name.trim() } };
    }

    private spending_summary(input: JsonObject): ToolResult {
        const document = this.repository.document();
        const now = this.repository.now();
        const account_text = FinanceTools.optional_string(input, "account");
        const account = account_text === undefined ? undefined : this.require_account(document, account_text);
        const currency_text = FinanceTools.optional_string(input, "currency");
        const currency = account?.currency ?? (currency_text === undefined ? FinanceStats.currencies(document)[0] : Money.currency(currency_text));
        if (currency === undefined) {
            return { summary: "No accounts yet", currencies: [] };
        }
        let from: Date;
        let to: Date;
        let previous_from: Date;
        let previous_to: Date;
        const from_text = FinanceTools.optional_string(input, "from");
        if (from_text !== undefined) {
            from = this.optional_range_start(input, "from") ?? now;
            to = this.optional_range_end(input, "to") ?? now;
            if (to <= from) {
                throw new InvalidParamsError("to comes after from");
            }
            previous_to = from;
            previous_from = new Date(from.getTime() - (to.getTime() - from.getTime()));
        } else {
            const unit = FinanceTools.period_unit(FinanceTools.optional_string(input, "period") ?? "month");
            const anchor_text = FinanceTools.optional_string(input, "date");
            const period = FinanceTime.period(unit, anchor_text === undefined ? now : FinanceTime.read(anchor_text).date);
            const previous = FinanceTime.shift(period, -1);
            from = period.start;
            to = period.end;
            previous_from = previous.start;
            previous_to = previous.end;
        }
        const totals = FinanceStats.range_totals(document, from, to, currency, account?.id);
        const previous_totals = FinanceStats.range_totals(document, previous_from, previous_to, currency, account?.id);
        const change = FinanceStats.change(totals.spent, previous_totals.spent);
        return {
            summary: `Spent ${Money.format(totals.spent, currency)} from ${FinanceTime.date_key(from)} to ${FinanceTime.date_key(new Date(to.getTime() - 1))}`,
            ...this.clock(),
            currency,
            currencies: FinanceStats.currencies(document),
            from: FinanceTime.iso(from),
            to: FinanceTime.iso(to),
            ...this.totals_view(totals),
            net: Money.round(totals.income - totals.spent, currency),
            previous: {
                from: FinanceTime.iso(previous_from),
                to: FinanceTime.iso(previous_to),
                spent: previous_totals.spent,
                income: previous_totals.income,
            },
            spent_change_percent: change === null ? null : Math.round(change * 1000) / 10,
        };
    }

    private fetch_plan(): ToolResult {
        const document = this.repository.document();
        const list_accounts = MailFetch.plan(document, this.repository.now());
        return {
            summary: `Planned reading mail for ${FinanceTools.count_text(list_accounts.length, "account")}`,
            ...this.clock(),
            accounts: FinanceCodec.json(list_accounts),
            steps: MailFetch.LIST_STEPS,
            categories: document.list_categories.map((category: Category) => category.name),
            own_accounts: document.list_accounts
                .filter((account: Account) => !account.is_archived)
                .map((account: Account) => ({ id: account.id, name: account.name, kind: account.kind, last_digits: Money.last_digits(account.number) })),
        };
    }

    private async mark_fetched(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const account = this.require_account(document, FinanceTools.string(input, "account"));
        const through_text = FinanceTools.optional_string(input, "through");
        const through = through_text === undefined ? null : FinanceTime.iso(FinanceTime.read(through_text).date);
        await this.repository.apply({ kind: "mark_fetched", account_id: account.id, through, run_at: FinanceTime.iso(this.repository.now()) });
        return { summary: `Read ${account.name}'s mail${through === null ? "" : ` through ${through}`}` };
    }

    private async new_transaction(document: FinanceDocument, account: Account, input: JsonObject, default_source: TransactionSource): Promise<Transaction> {
        const kind = FinanceTools.transaction_kind(FinanceTools.optional_string(input, "kind") ?? "expense");
        const occurred_text = FinanceTools.optional_string(input, "occurred_at");
        const moment = occurred_text === undefined ? { date: this.repository.now(), has_time: true } : FinanceTime.read(occurred_text);
        const category_text = FinanceTools.optional_string(input, "category");
        const to_text = FinanceTools.optional_string(input, "to_account");
        const counter = to_text === undefined ? undefined : this.require_account(document, to_text);
        if (kind === "transfer" && counter === undefined) {
            throw new InvalidParamsError("a transfer names to_account, the user's account the money went to");
        }
        const message = input["message_id"];
        const now_text = FinanceTime.iso(this.repository.now());
        return {
            id: FinanceModel.new_id("transaction"),
            account_id: account.id,
            kind,
            amount: FinanceModel.signed_amount(kind, Money.parse(input["amount"], account.currency), account.currency),
            occurred_at: FinanceTime.iso(moment.date),
            has_time: moment.has_time,
            merchant: FinanceTools.optional_string(input, "merchant")?.trim() ?? "",
            note: FinanceTools.optional_string(input, "note")?.trim() ?? "",
            category_id: category_text === undefined ? null : this.require_category(document, category_text).id,
            list_participants: input["participants"] === undefined ? [] : await this.participants(input["participants"]),
            counter_account_id: counter?.id ?? null,
            counter_amount: counter === undefined || input["to_amount"] === undefined ? null : Money.parse(input["to_amount"], counter.currency),
            source: typeof message === "string" || typeof message === "number" ? "mail" : default_source,
            message_id: typeof message === "string" || typeof message === "number" ? String(message) : null,
            created_at: now_text,
            updated_at: now_text,
        };
    }

    private async participants(raw: JsonValue | undefined): Promise<Participant[]> {
        if (!Array.isArray(raw)) {
            throw new InvalidParamsError("participants is a list of names or People ids");
        }
        const list_people = await this.repository.people();
        return raw.filter((item: JsonValue): item is string => typeof item === "string" && item.trim() !== "").map((text: string) => {
            const wanted = text.trim().replace(/^@/, "").replace(/-/g, " ").toLowerCase();
            const person = list_people.find((candidate: Person) => candidate.id === text)
                ?? list_people.find((candidate: Person) => candidate.name.toLowerCase() === wanted)
                ?? FinanceTools.only(list_people.filter((candidate: Person) => candidate.name.toLowerCase().split(/\s+/)[0] === wanted));
            return person === undefined ? { person_id: null, name: text.trim().replace(/^@/, "") } : { person_id: person.id, name: person.name };
        });
    }

    private transactions_to_delete(document: FinanceDocument, input: JsonObject): Transaction[] {
        const list_ids = FinanceTools.strings(input, "ids") ?? [];
        const single = FinanceTools.optional_string(input, "id");
        if (single !== undefined) {
            list_ids.push(single);
        }
        if (list_ids.length === 0) {
            throw new InvalidParamsError("name the transaction with id, or several with ids");
        }
        return list_ids.map((id: string) => this.require_transaction(document, id));
    }

    private account_view(document: FinanceDocument, account: Account): JsonObject {
        const balance = FinanceModel.balance(document, account);
        const view: JsonObject = {
            id: account.id,
            kind: account.kind,
            name: account.name,
            institution: account.institution,
            number: Money.mask(account.number),
            currency: account.currency,
            balance,
            opening_balance: account.opening_balance,
            opening_date: account.opening_date,
            parent_account_id: account.parent_id,
            mail_senders: account.list_mail_senders,
            mail_read_through: account.fetch.last_message_at,
            archived: account.is_archived,
        };
        if (account.card !== null) {
            view["card"] = {
                network: account.card.network,
                card_type: account.card.card_type,
                credit_limit: account.card.credit_limit,
                available_credit: account.card.credit_limit === null ? null : Money.round(account.card.credit_limit + balance, account.currency),
                statement_day: account.card.statement_day,
                due_day: account.card.due_day,
            };
        }
        return view;
    }

    private transaction_view(document: FinanceDocument, transaction: Transaction): JsonObject {
        const account = FinanceModel.account(document, transaction.account_id);
        const view: JsonObject = {
            id: transaction.id,
            account_id: transaction.account_id,
            account: account?.name ?? transaction.account_id,
            currency: account?.currency ?? "",
            kind: transaction.kind,
            amount: transaction.amount,
            occurred_at: transaction.has_time ? transaction.occurred_at : FinanceTime.date_key(FinanceTime.parse(transaction.occurred_at)),
            merchant: transaction.merchant,
            category: FinanceModel.category(document, transaction.category_id)?.name ?? null,
            participants: transaction.list_participants.map((participant: Participant) => participant.name),
            note: transaction.note,
            source: transaction.source,
        };
        if (transaction.kind === "transfer") {
            view["to_account_id"] = transaction.counter_account_id;
            view["to_account"] = transaction.counter_account_id === null ? null : FinanceModel.account(document, transaction.counter_account_id)?.name ?? null;
            view["to_amount"] = transaction.counter_amount;
        }
        return view;
    }

    private totals_view(totals: RangeTotals): JsonObject {
        const total = totals.spent;
        return {
            spent: totals.spent,
            income: totals.income,
            transaction_count: totals.count,
            untagged_count: totals.untagged_count,
            by_category: totals.list_categories.map((share: CategoryShare) => ({
                category: share.category_id === null ? null : share.name,
                spent: share.spent,
                share_percent: total <= 0 ? 0 : Math.round((share.spent / total) * 1000) / 10,
                count: share.count,
            })),
            by_account: totals.list_accounts.map((share) => ({ account_id: share.account_id, account: share.name, spent: share.spent })),
            top_merchants: totals.list_merchants.slice(0, FinanceTools.TOP_MERCHANT_COUNT).map((share) => ({ merchant: share.merchant, spent: share.spent, count: share.count })),
        };
    }

    private describe(document: FinanceDocument, transaction: Transaction): string {
        const account = FinanceModel.account(document, transaction.account_id);
        const amount = Money.format(Math.abs(transaction.amount), account?.currency ?? Money.DEFAULT_CURRENCY);
        const day = FinanceTime.short(FinanceTime.parse(transaction.occurred_at), false);
        if (transaction.kind === "transfer") {
            const counter = transaction.counter_account_id === null ? undefined : FinanceModel.account(document, transaction.counter_account_id);
            return `${amount} from ${account?.name ?? "an account"} to ${counter?.name ?? "an account"} on ${day}`;
        }
        if (transaction.kind === "correction") {
            return `a correction of ${Money.format(transaction.amount, account?.currency ?? Money.DEFAULT_CURRENCY, { is_signed: true })} to ${account?.name ?? "an account"}`;
        }
        const merchant = transaction.merchant === "" ? "" : ` at ${transaction.merchant}`;
        return `${amount}${merchant} on ${day}`;
    }

    private clock(): JsonObject {
        return {
            now: FinanceTime.iso(this.repository.now()),
            time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        };
    }

    private optional_range_start(input: JsonObject, key: string): Date | undefined {
        const text = FinanceTools.optional_string(input, key);
        if (text === undefined) {
            return undefined;
        }
        const moment = FinanceTime.read(text);
        return moment.has_time ? moment.date : FinanceTime.day_start(text.trim());
    }

    private optional_range_end(input: JsonObject, key: string): Date | undefined {
        const text = FinanceTools.optional_string(input, key);
        if (text === undefined) {
            return undefined;
        }
        const moment = FinanceTime.read(text);
        return moment.has_time ? moment.date : FinanceTime.add_days(FinanceTime.day_start(text.trim()), 1);
    }

    private require_account(document: FinanceDocument, text: string): Account {
        const trimmed = text.trim();
        const lowered = trimmed.toLowerCase();
        const account = FinanceModel.account(document, trimmed)
            ?? FinanceTools.only(document.list_accounts.filter((candidate: Account) => candidate.name.toLowerCase() === lowered))
            ?? FinanceTools.only(document.list_accounts.filter((candidate: Account) => trimmed.length >= 3 && Money.last_digits(candidate.number) !== "" && Money.last_digits(candidate.number).endsWith(trimmed)));
        if (account === undefined) {
            const names = document.list_accounts.map((candidate: Account) => `${candidate.name} (${candidate.id})`).join(", ");
            throw new FinanceError(`there is no single account ${text}; the accounts are: ${names === "" ? "none yet" : names}`);
        }
        return account;
    }

    private require_transaction(document: FinanceDocument, id: string): Transaction {
        const transaction = FinanceModel.transaction(document, id);
        if (transaction === undefined) {
            throw new FinanceError(`there is no transaction ${id}; find it with list_transactions`);
        }
        return transaction;
    }

    private require_category(document: FinanceDocument, text: string): Category {
        const category = FinanceModel.find_category(document, text);
        if (category === undefined) {
            const names = document.list_categories.map((candidate: Category) => candidate.name).join(", ");
            throw new FinanceError(`there is no category ${text}; the categories are: ${names}. Add one with add_category if the user wants it`);
        }
        return category;
    }

    private static only<T>(list_items: readonly T[]): T | undefined {
        return list_items.length === 1 ? list_items[0] : undefined;
    }

    private static card(input: JsonObject, current: CardDetails | null): CardDetails {
        const network = FinanceTools.optional_string(input, "network");
        const card_type = FinanceTools.optional_string(input, "card_type");
        return {
            network: network === undefined ? current?.network ?? "other" : FinanceTools.card_network(network),
            card_type: card_type === undefined ? current?.card_type ?? "credit" : FinanceTools.card_type(card_type),
            credit_limit: input["credit_limit"] === undefined ? current?.credit_limit ?? null : FinanceTools.optional_number(input, "credit_limit"),
            statement_day: input["statement_day"] === undefined ? current?.statement_day ?? null : FinanceTools.optional_number(input, "statement_day"),
            due_day: input["due_day"] === undefined ? current?.due_day ?? null : FinanceTools.optional_number(input, "due_day"),
        };
    }

    private static account_kind(text: string): AccountKind {
        const kind = FinanceModel.LIST_ACCOUNT_KINDS.find((candidate: AccountKind) => candidate === text);
        if (kind === undefined) {
            throw new InvalidParamsError(`${text} is not bank, card or wallet`);
        }
        return kind;
    }

    private static transaction_kind(text: string): TransactionKind {
        const kind = FinanceModel.LIST_TRANSACTION_KINDS.find((candidate: TransactionKind) => candidate === text);
        if (kind === undefined) {
            throw new InvalidParamsError(`${text} is not expense, income, refund, transfer or correction`);
        }
        return kind;
    }

    private static card_network(text: string): CardNetwork {
        return FinanceModel.LIST_CARD_NETWORKS.find((candidate: CardNetwork) => candidate === text.toLowerCase()) ?? "other";
    }

    private static card_type(text: string): CardType {
        if (text !== "credit" && text !== "debit") {
            throw new InvalidParamsError(`${text} is not credit or debit`);
        }
        return text;
    }

    private static period_unit(text: string): PeriodUnit {
        const unit = FinanceTime.LIST_UNITS.find((candidate: PeriodUnit) => candidate === text);
        if (unit === undefined) {
            throw new InvalidParamsError(`${text} is not day, week or month`);
        }
        return unit;
    }

    private static string(input: JsonObject, key: string): string {
        const value = input[key];
        if (typeof value !== "string" || value.trim() === "") {
            throw new InvalidParamsError(`${key} is required, as text`);
        }
        return value;
    }

    private static optional_string(input: JsonObject, key: string): string | undefined {
        const value = input[key];
        if (value === undefined || value === null) {
            return undefined;
        }
        if (typeof value !== "string") {
            throw new InvalidParamsError(`${key} is text`);
        }
        return value.trim() === "" ? undefined : value;
    }

    private static optional_date(input: JsonObject, key: string): string | undefined {
        const text = FinanceTools.optional_string(input, key);
        return text === undefined ? undefined : FinanceTime.date_key(FinanceTime.read(text).date);
    }

    private static optional_boolean(input: JsonObject, key: string): boolean | undefined {
        const value = input[key];
        if (value === undefined || value === null) {
            return undefined;
        }
        if (typeof value !== "boolean") {
            throw new InvalidParamsError(`${key} is true or false`);
        }
        return value;
    }

    private static optional_number(input: JsonObject, key: string): number | null {
        const value = input[key];
        if (value === undefined || value === null) {
            return null;
        }
        if (typeof value !== "number" || !Number.isFinite(value)) {
            throw new InvalidParamsError(`${key} is a number`);
        }
        return value;
    }

    private static optional_integer(input: JsonObject, key: string): number | undefined {
        const value = FinanceTools.optional_number(input, key);
        if (value === null) {
            return undefined;
        }
        if (!Number.isInteger(value) || value < 1) {
            throw new InvalidParamsError(`${key} is a whole number from 1`);
        }
        return value;
    }

    private static strings(input: JsonObject, key: string): string[] | undefined {
        const value = input[key];
        if (value === undefined || value === null) {
            return undefined;
        }
        if (!Array.isArray(value)) {
            throw new InvalidParamsError(`${key} is a list of text`);
        }
        return value.filter((item: JsonValue): item is string => typeof item === "string");
    }

    private static count_text(count: number, singular: string, plural = `${singular}s`): string {
        return `${count} ${count === 1 ? singular : plural}`;
    }
}
