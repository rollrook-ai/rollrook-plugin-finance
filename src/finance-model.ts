import { FinanceError } from "./finance-error.js";
import { FinanceTime } from "./finance-time.js";
import { Money } from "./money.js";

/** What an account is: a bank account, a card, or an online wallet. */
export type AccountKind = "bank" | "card" | "wallet";

/** A card's payment network. */
export type CardNetwork = "visa" | "mastercard" | "amex" | "unionpay" | "jcb" | "discover" | "other";

/** Whether a card borrows (credit) or spends from an account (debit). */
export type CardType = "credit" | "debit";

/** What a card has beyond an account. */
export interface CardDetails {
    network: CardNetwork;
    card_type: CardType;
    /** The most it may owe, for a credit card. */
    credit_limit: number | null;
    /** The day of the month its statement closes, 1–31. */
    statement_day: number | null;
    /** The day of the month its bill is due, 1–31. */
    due_day: number | null;
}

/** How far the mail of an account has been read. */
export interface FetchMark {
    /** The newest message read for it, ISO 8601. */
    last_message_at: string | null;
    /** When it was last read, ISO 8601. */
    last_run_at: string | null;
}

/** A bank account, a card or an online wallet. */
export interface Account {
    id: string;
    kind: AccountKind;
    /** What the user calls it: "Everyday", "Rewards Visa". */
    name: string;
    /** The bank, the card's issuer, or the wallet's provider. */
    institution: string;
    /** The account, card or wallet number; shown masked. */
    number: string;
    currency: string;
    /** Its balance on `opening_date`; negative for what a card owes. */
    opening_balance: number;
    /** YYYY-MM-DD. */
    opening_date: string;
    /** The bank account a card belongs to, or null. */
    parent_id: string | null;
    card: CardDetails | null;
    /** The addresses or domains its notification mail comes from. */
    list_mail_senders: string[];
    fetch: FetchMark;
    is_archived: boolean;
}

/** What a transaction is, which decides whether it counts as spending. */
export type TransactionKind = "expense" | "income" | "refund" | "transfer" | "correction";

/** Who a transaction was with: someone from People, or a name alone. */
export interface Participant {
    person_id: string | null;
    name: string;
}

/** Where a transaction came from. */
export type TransactionSource = "manual" | "mail" | "assistant";

/** Money in or out of one account, or moved between two of the user's own. */
export interface Transaction {
    id: string;
    account_id: string;
    kind: TransactionKind;
    /** Its effect on the account's balance, in the account's currency: negative for money out. */
    amount: number;
    /** ISO 8601. */
    occurred_at: string;
    /** Whether `occurred_at` holds a time of day, or a date alone. */
    has_time: boolean;
    /** The shop, payer or payee. */
    merchant: string;
    note: string;
    /** Its tag, or null while it has none. */
    category_id: string | null;
    list_participants: Participant[];
    /** For a transfer: the user's account it went to. */
    counter_account_id: string | null;
    /** For a transfer: what arrived there, in that account's currency. */
    counter_amount: number | null;
    source: TransactionSource;
    /** The mail message it was read from. */
    message_id: string | null;
    created_at: string;
    updated_at: string;
}

/** A tag for transactions. */
export interface Category {
    id: string;
    name: string;
    /** #rrggbb. */
    color: string;
}

/** What a deletion removed, kept so it can be put back. */
export interface TrashEntry {
    id: string;
    deleted_at: string;
    list_accounts: Account[];
    list_transactions: Transaction[];
}

/** Everything the plugin keeps, in `finance.json`. */
export interface FinanceDocument {
    version: number;
    /** Goes up by one with every change. */
    revision: number;
    list_accounts: Account[];
    list_transactions: Transaction[];
    list_categories: Category[];
    list_trash: TrashEntry[];
}

/** The fields of an account a change may set. */
export type AccountChanges = Partial<Omit<Account, "id" | "fetch">>;

/** The fields of a transaction a change may set. */
export type TransactionChanges = Partial<Omit<Transaction, "id" | "created_at" | "updated_at" | "source" | "message_id">>;

/** A change to the document; ids are chosen by whoever makes it, so it applies the same everywhere. */
export type FinanceOp =
    | { kind: "add_account"; account: Account }
    | { kind: "update_account"; id: string; changes: AccountChanges }
    | { kind: "delete_account"; id: string; trash_id: string }
    | { kind: "add_transactions"; list_transactions: Transaction[] }
    | { kind: "update_transaction"; id: string; changes: TransactionChanges }
    | { kind: "delete_transactions"; list_ids: string[]; trash_id: string }
    | { kind: "restore"; trash_id: string }
    | { kind: "add_category"; category: Category }
    | { kind: "update_category"; id: string; name?: string; color?: string }
    | { kind: "delete_category"; id: string }
    | { kind: "mark_fetched"; account_id: string; through: string | null; run_at: string };

/** A transaction as it may be recorded: what the model needs to check it against those kept. */
export interface TransactionCandidate {
    account_id: string;
    amount: number;
    occurred_at: string;
    has_time: boolean;
    merchant: string;
    message_id: string | null;
}

/**
 * The finance document and the changes made to it: accounts, their
 * transactions and balances, categories, and the trash. Every change goes
 * through `apply`, which checks it and returns a new document.
 */
export class FinanceModel {
    static readonly VERSION = 1;

    /** How many deletions the trash keeps. */
    static readonly TRASH_LIMIT = 50;

    /** A transfer's other side recorded within this many days is the same transfer. */
    static readonly TRANSFER_MATCH_DAYS = 3;

    /** Two charges of the same amount and merchant this close are one. */
    static readonly DUPLICATE_WINDOW_MINUTES = 10;

    /** A color for each category the user starts with, then for new ones in turn. */
    static readonly LIST_PALETTE = [
        "#ef6f8e",
        "#5aa9f0",
        "#8b7cf6",
        "#2fbf9b",
        "#e36bd0",
        "#4cc3e0",
        "#9bd36a",
        "#6f86f7",
        "#f08bb0",
        "#58d0b5",
        "#b48cf2",
        "#7fb4ff",
    ];

    /** The categories a new document starts with. */
    static readonly LIST_SEED_CATEGORIES = [
        "Dining",
        "Transport",
        "Groceries",
        "Shopping",
        "Housing",
        "Investment",
        "Tax",
        "Token subscription",
        "Income",
        "Transfer",
    ];

    static readonly LIST_ACCOUNT_KINDS: readonly AccountKind[] = ["bank", "card", "wallet"];

    static readonly LIST_TRANSACTION_KINDS: readonly TransactionKind[] = ["expense", "income", "refund", "transfer", "correction"];

    static readonly LIST_CARD_NETWORKS: readonly CardNetwork[] = ["visa", "mastercard", "amex", "unionpay", "jcb", "discover", "other"];

    static readonly COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

    /**
     * @returns a document with nothing in it
     */
    static empty(): FinanceDocument {
        return {
            version: FinanceModel.VERSION,
            revision: 0,
            list_accounts: [],
            list_transactions: [],
            list_categories: [],
            list_trash: [],
        };
    }

    /**
     * @returns the document a new user starts with: no accounts, the seed categories
     */
    static initial(): FinanceDocument {
        const document = FinanceModel.empty();
        document.list_categories = FinanceModel.LIST_SEED_CATEGORIES.map((name: string, index: number) => ({
            id: `category-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
            name,
            color: FinanceModel.LIST_PALETTE[index % FinanceModel.LIST_PALETTE.length] ?? "#8b7cf6",
        }));
        return document;
    }

    /**
     * @param prefix - what the id is for
     * @returns a new id, unique enough for one user's data
     */
    static new_id(prefix: string): string {
        const random = typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID().slice(0, 13)
            : Math.random().toString(36).slice(2, 15);
        return `${prefix}-${random}`;
    }

    /**
     * Apply a change.
     *
     * @param document - the document as it is
     * @param op - the change
     * @param now - the current moment
     * @returns the new document; the old one is left as it was
     * @throws FinanceError when the change cannot be made
     */
    static apply(document: FinanceDocument, op: FinanceOp, now: Date): FinanceDocument {
        const next: FinanceDocument = structuredClone(document);
        switch (op.kind) {
            case "add_account":
                FinanceModel.add_account(next, op.account);
                break;
            case "update_account":
                FinanceModel.update_account(next, op.id, op.changes);
                break;
            case "delete_account":
                FinanceModel.delete_account(next, op.id, op.trash_id, now);
                break;
            case "add_transactions":
                for (const transaction of op.list_transactions) {
                    FinanceModel.add_transaction(next, transaction);
                }
                break;
            case "update_transaction":
                FinanceModel.update_transaction(next, op.id, op.changes, now);
                break;
            case "delete_transactions":
                FinanceModel.delete_transactions(next, op.list_ids, op.trash_id, now);
                break;
            case "restore":
                FinanceModel.restore(next, op.trash_id);
                break;
            case "add_category":
                FinanceModel.add_category(next, op.category);
                break;
            case "update_category":
                FinanceModel.update_category(next, op.id, op.name, op.color);
                break;
            case "delete_category":
                FinanceModel.delete_category(next, op.id);
                break;
            case "mark_fetched":
                FinanceModel.mark_fetched(next, op.account_id, op.through, op.run_at);
                break;
        }
        next.revision = document.revision + 1;
        return next;
    }

    /**
     * @param document - the document
     * @param id - an account's id
     * @returns the account, or undefined
     */
    static account(document: FinanceDocument, id: string): Account | undefined {
        return document.list_accounts.find((account: Account) => account.id === id);
    }

    /**
     * @param document - the document
     * @param id - a transaction's id
     * @returns the transaction, or undefined
     */
    static transaction(document: FinanceDocument, id: string): Transaction | undefined {
        return document.list_transactions.find((transaction: Transaction) => transaction.id === id);
    }

    /**
     * @param document - the document
     * @param id - a category's id
     * @returns the category, or undefined
     */
    static category(document: FinanceDocument, id: string | null): Category | undefined {
        return id === null ? undefined : document.list_categories.find((category: Category) => category.id === id);
    }

    /**
     * Find a category by its id or its name, in any case.
     *
     * @param document - the document
     * @param text - an id or a name
     * @returns the category, or undefined
     */
    static find_category(document: FinanceDocument, text: string): Category | undefined {
        const lowered = text.trim().toLowerCase();
        return document.list_categories.find((category: Category) => category.id === text || category.name.toLowerCase() === lowered);
    }

    /**
     * An account's balance.
     *
     * @param document - the document
     * @param account - the account
     * @param at - the moment; now and everything recorded when not given
     * @returns its opening balance with every transaction up to that moment
     */
    static balance(document: FinanceDocument, account: Account, at?: Date): number {
        let balance = account.opening_balance;
        for (const transaction of document.list_transactions) {
            if (at !== undefined && FinanceTime.parse(transaction.occurred_at) > at) {
                continue;
            }
            if (transaction.account_id === account.id) {
                balance += transaction.amount;
            }
            if (transaction.counter_account_id === account.id && transaction.counter_amount !== null) {
                balance += transaction.counter_amount;
            }
        }
        return Money.round(balance, account.currency);
    }

    /**
     * @param document - the document
     * @param account_id - an account's id
     * @returns the cards under it
     */
    static cards_of(document: FinanceDocument, account_id: string): Account[] {
        return document.list_accounts.filter((account: Account) => account.parent_id === account_id);
    }

    /**
     * The transaction already kept that a new one is the same as: one from
     * the same message with the same amount, the other side of a transfer
     * already recorded from the other account, or a charge of the same
     * amount at the same merchant at nearly the same time.
     *
     * @param document - the document
     * @param candidate - the transaction about to be recorded
     * @returns the one kept, or undefined when it is new
     */
    static find_duplicate(document: FinanceDocument, candidate: TransactionCandidate): Transaction | undefined {
        const occurred = FinanceTime.parse(candidate.occurred_at);
        const merchant = FinanceModel.merchant_key(candidate.merchant);
        for (const kept of document.list_transactions) {
            const kept_at = FinanceTime.parse(kept.occurred_at);
            const minutes_apart = Math.abs(kept_at.getTime() - occurred.getTime()) / FinanceTime.MINUTE_MS;
            if (kept.account_id === candidate.account_id && kept.amount === candidate.amount) {
                if (candidate.message_id !== null && kept.message_id === candidate.message_id) {
                    return kept;
                }
                const is_same_merchant = merchant === "" || FinanceModel.merchant_key(kept.merchant) === ""
                    || FinanceModel.merchant_key(kept.merchant).includes(merchant)
                    || merchant.includes(FinanceModel.merchant_key(kept.merchant));
                const is_close = candidate.has_time && kept.has_time
                    ? minutes_apart <= FinanceModel.DUPLICATE_WINDOW_MINUTES
                    : FinanceTime.date_key(kept_at) === FinanceTime.date_key(occurred);
                const is_other_message = candidate.message_id !== null && kept.message_id !== null && kept.message_id !== candidate.message_id;
                if (is_same_merchant && is_close && !is_other_message) {
                    return kept;
                }
            }
            if (
                kept.kind === "transfer"
                && kept.counter_account_id === candidate.account_id
                && kept.counter_amount === candidate.amount
                && minutes_apart <= FinanceModel.TRANSFER_MATCH_DAYS * 24 * 60
            ) {
                return kept;
            }
        }
        return undefined;
    }

    /**
     * Sign an amount as its kind moves money.
     *
     * @param kind - the transaction's kind
     * @param amount - its size, or for a correction the signed change
     * @param currency - the account's currency
     * @returns negative for money out of the account
     */
    static signed_amount(kind: TransactionKind, amount: number, currency: string): number {
        if (kind === "correction") {
            return Money.round(amount, currency);
        }
        const size = Math.abs(Money.round(amount, currency));
        return kind === "expense" || kind === "transfer" ? -size : size;
    }

    /**
     * @param document - the document
     * @param account - an account
     * @returns its name as lists show it: "Harbor Bank Everyday •••• 4821"
     */
    static account_label(account: Account): string {
        const last = Money.last_digits(account.number);
        return last === "" ? account.name : `${account.name} ${Money.MASK_DOTS} ${last}`;
    }

    /**
     * @param document - the document
     * @returns the colour the next category takes
     */
    static next_color(document: FinanceDocument): string {
        return FinanceModel.LIST_PALETTE[document.list_categories.length % FinanceModel.LIST_PALETTE.length] ?? "#8b7cf6";
    }

    private static merchant_key(merchant: string): string {
        return merchant.toLowerCase().replace(/[^a-z0-9À-￿]/g, "");
    }

    private static add_account(document: FinanceDocument, account: Account): void {
        if (FinanceModel.account(document, account.id) !== undefined) {
            throw new FinanceError(`an account with the id ${account.id} exists already`);
        }
        FinanceModel.check_account(document, account);
        document.list_accounts.push(account);
    }

    private static update_account(document: FinanceDocument, id: string, changes: AccountChanges): void {
        const account = FinanceModel.require_account(document, id);
        const updated: Account = { ...account, ...changes, id, fetch: account.fetch };
        FinanceModel.check_account(document, updated);
        if (updated.currency !== account.currency && document.list_transactions.some((transaction: Transaction) => transaction.account_id === id)) {
            throw new FinanceError(`${account.name} has transactions in ${account.currency}; its currency cannot change`);
        }
        Object.assign(account, updated);
    }

    private static check_account(document: FinanceDocument, account: Account): void {
        if (account.name.trim() === "") {
            throw new FinanceError("an account needs a name");
        }
        if (!FinanceModel.LIST_ACCOUNT_KINDS.includes(account.kind)) {
            throw new FinanceError(`${account.kind} is not bank, card or wallet`);
        }
        account.currency = Money.currency(account.currency);
        account.opening_balance = Money.round(account.opening_balance, account.currency);
        FinanceTime.read(account.opening_date);
        if (account.parent_id !== null) {
            if (account.parent_id === account.id) {
                throw new FinanceError("an account cannot belong to itself");
            }
            const parent = FinanceModel.account(document, account.parent_id);
            if (parent === undefined || parent.kind !== "bank") {
                throw new FinanceError("a card belongs to a bank account");
            }
        }
        if (account.kind === "card" && account.card === null) {
            account.card = { network: "other", card_type: "debit", credit_limit: null, statement_day: null, due_day: null };
        }
        if (account.kind !== "card") {
            account.card = null;
        }
        if (account.card !== null) {
            for (const day of [account.card.statement_day, account.card.due_day]) {
                if (day !== null && (!Number.isInteger(day) || day < 1 || day > 31)) {
                    throw new FinanceError(`${day} is not a day of the month`);
                }
            }
        }
        account.list_mail_senders = [...new Set(account.list_mail_senders.map((sender: string) => sender.trim().toLowerCase()).filter((sender: string) => sender !== ""))];
    }

    private static delete_account(document: FinanceDocument, id: string, trash_id: string, now: Date): void {
        const account = FinanceModel.require_account(document, id);
        const set_ids = new Set([id, ...FinanceModel.cards_of(document, id).map((card: Account) => card.id)]);
        const list_accounts = document.list_accounts.filter((kept: Account) => set_ids.has(kept.id));
        const list_transactions = document.list_transactions.filter((transaction: Transaction) => set_ids.has(transaction.account_id));
        if (document.list_transactions.some((transaction: Transaction) => transaction.counter_account_id !== null && set_ids.has(transaction.counter_account_id) && !set_ids.has(transaction.account_id))) {
            throw new FinanceError(`${account.name} received transfers from other accounts; delete those transfers first, or archive it`);
        }
        document.list_accounts = document.list_accounts.filter((kept: Account) => !set_ids.has(kept.id));
        document.list_transactions = document.list_transactions.filter((transaction: Transaction) => !set_ids.has(transaction.account_id));
        FinanceModel.put_in_trash(document, { id: trash_id, deleted_at: FinanceTime.iso(now), list_accounts, list_transactions });
    }

    private static add_transaction(document: FinanceDocument, transaction: Transaction): void {
        if (FinanceModel.transaction(document, transaction.id) !== undefined) {
            throw new FinanceError(`a transaction with the id ${transaction.id} exists already`);
        }
        FinanceModel.check_transaction(document, transaction);
        document.list_transactions.push(transaction);
    }

    private static update_transaction(document: FinanceDocument, id: string, changes: TransactionChanges, now: Date): void {
        const transaction = FinanceModel.require_transaction(document, id);
        const updated: Transaction = { ...transaction, ...changes, id, updated_at: FinanceTime.iso(now) };
        if (changes.kind !== undefined || changes.amount !== undefined || changes.account_id !== undefined) {
            const account = FinanceModel.require_account(document, updated.account_id);
            updated.amount = FinanceModel.signed_amount(updated.kind, updated.amount, account.currency);
        }
        if (updated.kind !== "transfer") {
            updated.counter_account_id = null;
            updated.counter_amount = null;
        }
        FinanceModel.check_transaction(document, updated);
        Object.assign(transaction, updated);
    }

    private static check_transaction(document: FinanceDocument, transaction: Transaction): void {
        const account = FinanceModel.require_account(document, transaction.account_id);
        if (!FinanceModel.LIST_TRANSACTION_KINDS.includes(transaction.kind)) {
            throw new FinanceError(`${transaction.kind} is not expense, income, refund, transfer or correction`);
        }
        if (!Number.isFinite(transaction.amount)) {
            throw new FinanceError("a transaction needs an amount");
        }
        transaction.amount = Money.round(transaction.amount, account.currency);
        if (Number.isNaN(FinanceTime.parse(transaction.occurred_at).getTime())) {
            throw new FinanceError(`${transaction.occurred_at} is not a moment`);
        }
        if (transaction.category_id !== null && FinanceModel.category(document, transaction.category_id) === undefined) {
            throw new FinanceError(`there is no category ${transaction.category_id}`);
        }
        if (transaction.kind === "transfer") {
            if (transaction.counter_account_id === null) {
                throw new FinanceError("a transfer needs the account it went to");
            }
            if (transaction.counter_account_id === transaction.account_id) {
                throw new FinanceError("a transfer goes to another account");
            }
            const counter = FinanceModel.require_account(document, transaction.counter_account_id);
            const arrived = transaction.counter_amount ?? (counter.currency === account.currency ? -transaction.amount : null);
            if (arrived === null) {
                throw new FinanceError(`the transfer to ${counter.name} needs what arrived there, in ${counter.currency}`);
            }
            transaction.counter_amount = Math.abs(Money.round(arrived, counter.currency));
        }
    }

    private static delete_transactions(document: FinanceDocument, list_ids: readonly string[], trash_id: string, now: Date): void {
        if (list_ids.length === 0) {
            throw new FinanceError("name the transactions to delete");
        }
        const set_ids = new Set(list_ids);
        const list_transactions = [...set_ids].map((id: string) => FinanceModel.require_transaction(document, id));
        document.list_transactions = document.list_transactions.filter((kept: Transaction) => !set_ids.has(kept.id));
        FinanceModel.put_in_trash(document, { id: trash_id, deleted_at: FinanceTime.iso(now), list_accounts: [], list_transactions });
    }

    private static put_in_trash(document: FinanceDocument, entry: TrashEntry): void {
        document.list_trash.unshift(entry);
        document.list_trash = document.list_trash.slice(0, FinanceModel.TRASH_LIMIT);
    }

    private static restore(document: FinanceDocument, trash_id: string): void {
        const entry = document.list_trash.find((kept: TrashEntry) => kept.id === trash_id);
        if (entry === undefined) {
            throw new FinanceError(`nothing in the trash has the id ${trash_id}`);
        }
        for (const account of entry.list_accounts) {
            if (account.parent_id !== null && FinanceModel.account(document, account.parent_id) === undefined && !entry.list_accounts.some((other: Account) => other.id === account.parent_id)) {
                account.parent_id = null;
            }
            document.list_accounts.push(account);
        }
        for (const transaction of entry.list_transactions) {
            if (FinanceModel.category(document, transaction.category_id) === undefined) {
                transaction.category_id = null;
            }
            FinanceModel.add_transaction(document, transaction);
        }
        document.list_trash = document.list_trash.filter((kept: TrashEntry) => kept.id !== trash_id);
    }

    private static add_category(document: FinanceDocument, category: Category): void {
        const name = category.name.trim();
        if (name === "") {
            throw new FinanceError("a category needs a name");
        }
        if (FinanceModel.find_category(document, name) !== undefined || FinanceModel.category(document, category.id) !== undefined) {
            throw new FinanceError(`there is a category ${name} already`);
        }
        if (!FinanceModel.COLOR_PATTERN.test(category.color)) {
            throw new FinanceError(`${category.color} is not a color such as #5aa9f0`);
        }
        document.list_categories.push({ ...category, name });
    }

    private static update_category(document: FinanceDocument, id: string, name: string | undefined, color: string | undefined): void {
        const category = FinanceModel.category(document, id);
        if (category === undefined) {
            throw new FinanceError(`there is no category ${id}`);
        }
        if (name !== undefined) {
            const trimmed = name.trim();
            const other = FinanceModel.find_category(document, trimmed);
            if (trimmed === "" || (other !== undefined && other.id !== id)) {
                throw new FinanceError(trimmed === "" ? "a category needs a name" : `there is a category ${trimmed} already`);
            }
            category.name = trimmed;
        }
        if (color !== undefined) {
            if (!FinanceModel.COLOR_PATTERN.test(color)) {
                throw new FinanceError(`${color} is not a color such as #5aa9f0`);
            }
            category.color = color;
        }
    }

    private static delete_category(document: FinanceDocument, id: string): void {
        if (FinanceModel.category(document, id) === undefined) {
            throw new FinanceError(`there is no category ${id}`);
        }
        document.list_categories = document.list_categories.filter((category: Category) => category.id !== id);
        for (const transaction of document.list_transactions) {
            if (transaction.category_id === id) {
                transaction.category_id = null;
            }
        }
    }

    private static mark_fetched(document: FinanceDocument, account_id: string, through: string | null, run_at: string): void {
        const account = FinanceModel.require_account(document, account_id);
        if (through !== null) {
            const through_date = FinanceTime.parse(through);
            if (Number.isNaN(through_date.getTime())) {
                throw new FinanceError(`${through} is not a moment`);
            }
            const last = account.fetch.last_message_at === null ? undefined : FinanceTime.parse(account.fetch.last_message_at);
            if (last === undefined || through_date > last) {
                account.fetch.last_message_at = FinanceTime.iso(through_date);
            }
        }
        account.fetch.last_run_at = run_at;
    }

    private static require_account(document: FinanceDocument, id: string): Account {
        const account = FinanceModel.account(document, id);
        if (account === undefined) {
            throw new FinanceError(`there is no account ${id}`);
        }
        return account;
    }

    private static require_transaction(document: FinanceDocument, id: string): Transaction {
        const transaction = FinanceModel.transaction(document, id);
        if (transaction === undefined) {
            throw new FinanceError(`there is no transaction ${id}`);
        }
        return transaction;
    }
}
