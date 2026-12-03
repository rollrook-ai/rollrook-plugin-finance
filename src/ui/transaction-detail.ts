import type { Account, Category, Participant, Transaction, TransactionChanges, TransactionKind } from "../finance-model.js";
import { FinanceModel } from "../finance-model.js";
import { FinanceTime } from "../finance-time.js";
import { Money } from "../money.js";
import { Dom } from "./dom.js";
import { Fields, Picker } from "./fields.js";
import type { PickerOption } from "./fields.js";
import type { FinanceBoard } from "./finance-board.js";
import { Icons } from "./icons.js";
import { PeoplePicker } from "./people-picker.js";
import { Segmented } from "./segmented.js";

/**
 * The open transaction, edited in place: its amount and kind, merchant,
 * account, time, tag, people and note, each change kept as it is made. A new
 * transaction opens the same panel as a draft with an Add button.
 */
export class TransactionDetail {
    static readonly MAP_KIND_TITLES: Readonly<Record<TransactionKind, string>> = {
        expense: "Expense",
        income: "Income",
        refund: "Refund",
        transfer: "Transfer",
        correction: "Correction",
    };

    static readonly LIST_EDITABLE_KINDS: readonly TransactionKind[] = ["expense", "income", "refund", "transfer"];

    private readonly board: FinanceBoard;
    private readonly host: HTMLElement;
    private readonly on_close: () => void;
    private shown_id: string | null = null;
    private draft: Transaction | null = null;
    private rendered_key = "";

    /**
     * @param board - the view's board
     * @param host - where the panel is drawn
     * @param on_close - what closing it does
     */
    constructor(board: FinanceBoard, host: HTMLElement, on_close: () => void) {
        this.board = board;
        this.host = host;
        this.on_close = on_close;
        this.host.classList.add("detail");
    }

    /** Whether a draft is open. */
    get is_drafting(): boolean {
        return this.draft !== null;
    }

    /**
     * Open a new transaction as a draft, on the account picked or the first.
     */
    open_draft(): void {
        const document = this.board.client.document;
        const account = this.board.account ?? document.list_accounts.find((candidate: Account) => !candidate.is_archived);
        if (account === undefined) {
            return;
        }
        const now = FinanceTime.iso(new Date());
        this.draft = {
            id: FinanceModel.new_id("transaction"),
            account_id: account.id,
            kind: "expense",
            amount: 0,
            occurred_at: now,
            has_time: true,
            merchant: "",
            note: "",
            category_id: null,
            list_participants: [],
            counter_account_id: null,
            counter_amount: null,
            source: "manual",
            message_id: null,
            created_at: now,
            updated_at: now,
        };
        this.board.select_transaction(null);
        this.rendered_key = "";
        this.render();
        this.host.querySelector<HTMLInputElement>(".detail-amount-input")?.focus();
    }

    /** Draw the open transaction, or close the panel when there is none. */
    render(): void {
        const transaction = this.draft ?? this.board.selected_transaction;
        const is_open = transaction !== undefined;
        this.host.classList.toggle("is-open", is_open);
        if (transaction === undefined) {
            this.shown_id = null;
            return;
        }
        const key = `${transaction.id}|${transaction.updated_at}|${this.board.client.document.revision}|${this.board.client.people.length}`;
        const is_focused = this.host.contains(document.activeElement) && document.activeElement !== document.body;
        if (key === this.rendered_key || (this.shown_id === transaction.id && is_focused && this.draft === null)) {
            this.rendered_key = key;
            return;
        }
        this.rendered_key = key;
        this.shown_id = transaction.id;
        this.host.replaceChildren(this.panel(transaction));
    }

    private close(): void {
        this.draft = null;
        this.on_close();
    }

    private change(transaction: Transaction, changes: TransactionChanges): void {
        if (this.draft !== null) {
            const account = FinanceModel.account(this.board.client.document, changes.account_id ?? this.draft.account_id);
            this.draft = { ...this.draft, ...changes };
            if (account !== undefined) {
                this.draft.amount = FinanceModel.signed_amount(this.draft.kind, this.draft.amount, account.currency);
            }
            this.rendered_key = "";
            this.render();
            return;
        }
        this.board.send({ kind: "update_transaction", id: transaction.id, changes });
    }

    private panel(transaction: Transaction): HTMLElement {
        const document = this.board.client.document;
        const account = FinanceModel.account(document, transaction.account_id);
        const currency = account?.currency ?? Money.DEFAULT_CURRENCY;
        const panel = Dom.element("div", "detail-inner");
        const bar = Dom.element("div", "detail-bar");
        const close = Dom.icon_button(Icons.CLOSE, "Close", "icon-button");
        close.addEventListener("click", () => this.close());
        bar.append(close, Dom.element("span", "rr-grow"));
        if (transaction.source === "mail") {
            const from_mail = Dom.icon(Icons.MAIL, "detail-source");
            from_mail.title = "Read from mail";
            bar.append(from_mail);
        }
        if (this.draft === null) {
            const remove = Dom.icon_button(Icons.TRASH, "Delete", "icon-button");
            remove.addEventListener("click", () => {
                this.board.send({ kind: "delete_transactions", list_ids: [transaction.id], trash_id: FinanceModel.new_id("trash") });
                this.close();
            });
            bar.append(remove);
        }
        const body = Dom.element("div", "detail-body");
        body.append(this.amount_block(transaction, currency));
        if (transaction.kind === "correction") {
            body.append(Dom.element("div", "kind-badge", "Correction"));
        } else {
            const kind = new Segmented({
                label: "Kind",
                list_choices: TransactionDetail.LIST_EDITABLE_KINDS.map((candidate: TransactionKind) => ({ key: candidate, label: TransactionDetail.MAP_KIND_TITLES[candidate] })),
                class_name: "segmented kind-control",
                on_select: (key: string) => {
                    const next = TransactionDetail.LIST_EDITABLE_KINDS.find((candidate: TransactionKind) => candidate === key) ?? "expense";
                    if (next === transaction.kind) {
                        return;
                    }
                    const changes: TransactionChanges = { kind: next, amount: Math.abs(transaction.amount) };
                    if (next === "transfer") {
                        const other = document.list_accounts.find((candidate: Account) => candidate.id !== transaction.account_id && candidate.currency === currency && !candidate.is_archived);
                        if (other === undefined) {
                            kind.show(transaction.kind);
                            return;
                        }
                        changes.counter_account_id = other.id;
                        changes.category_id = FinanceModel.find_category(document, "Transfer")?.id ?? transaction.category_id;
                    }
                    this.change(transaction, changes);
                },
            });
            kind.show(transaction.kind);
            body.append(kind.element);
        }
        const merchant = Fields.input(transaction.merchant, transaction.kind === "income" ? "From" : "Where");
        merchant.classList.add("detail-merchant");
        merchant.addEventListener("change", () => this.change(transaction, { merchant: merchant.value.trim() }));
        body.append(merchant);
        body.append(this.fields(transaction));
        body.append(this.tags(transaction));
        body.append(this.people(transaction));
        const note = Dom.element("textarea", "detail-note");
        note.placeholder = "Note";
        note.value = transaction.note;
        note.rows = 2;
        note.addEventListener("input", () => Dom.fit(note));
        note.addEventListener("change", () => this.change(transaction, { note: note.value.trim() }));
        body.append(note);
        requestAnimationFrame(() => Dom.fit(note));
        panel.append(bar, body);
        if (this.draft !== null) {
            const footer = Dom.element("div", "detail-footer");
            const cancel = Dom.element("button", "", "Cancel");
            cancel.type = "button";
            cancel.addEventListener("click", () => this.close());
            const add = Dom.element("button", "rr-primary", "Add");
            add.type = "button";
            add.addEventListener("click", () => this.commit_draft());
            footer.append(cancel, add);
            panel.append(footer);
        }
        return panel;
    }

    private commit_draft(): void {
        const draft = this.draft;
        if (draft === null) {
            return;
        }
        const amount_input = this.host.querySelector<HTMLInputElement>(".detail-amount-input");
        const amount = amount_input === null ? null : Fields.read_number(amount_input);
        if (amount === null || amount === 0) {
            if (amount_input !== null) {
                Fields.shake(amount_input);
            }
            return;
        }
        const account = FinanceModel.account(this.board.client.document, draft.account_id);
        const transaction = { ...draft, amount: FinanceModel.signed_amount(draft.kind, amount, account?.currency ?? Money.DEFAULT_CURRENCY) };
        if (this.board.send({ kind: "add_transactions", list_transactions: [transaction] })) {
            this.draft = null;
            this.board.select_transaction(transaction.id);
        }
    }

    private amount_block(transaction: Transaction, currency: string): HTMLElement {
        const block = Dom.element("div", "detail-amount");
        const sign = transaction.kind === "correction" ? (transaction.amount < 0 ? "−" : "+") : transaction.amount < 0 ? "−" : transaction.amount > 0 ? "+" : "";
        block.append(Dom.element("span", "detail-sign", sign));
        const input = Fields.input(transaction.amount === 0 ? "" : String(Math.abs(transaction.amount)), "0.00");
        input.inputMode = "decimal";
        input.classList.add("detail-amount-input");
        input.setAttribute("aria-label", "Amount");
        input.addEventListener("change", () => {
            const value = Fields.read_number(input);
            if (value === null) {
                return;
            }
            this.change(transaction, { amount: transaction.kind === "correction" ? Math.sign(transaction.amount || 1) * Math.abs(value) : Math.abs(value) });
        });
        block.append(input, Dom.element("span", "detail-currency", currency));
        block.classList.toggle("is-in", transaction.amount > 0);
        return block;
    }

    private fields(transaction: Transaction): HTMLElement {
        const document = this.board.client.document;
        const list = Dom.element("div", "detail-fields");
        const list_options = document.list_accounts
            .filter((account: Account) => !account.is_archived || account.id === transaction.account_id || account.id === transaction.counter_account_id)
            .map((account: Account): PickerOption => ({ value: account.id, label: FinanceModel.account_label(account), icon: TransactionDetail.kind_icon(account) }));
        const account_picker = new Picker({
            list_options,
            value: transaction.account_id,
            label: "Account",
            on_change: (value: string) => this.change(transaction, { account_id: value, amount: Math.abs(transaction.amount) }),
        });
        list.append(TransactionDetail.field(Icons.WALLET, transaction.kind === "transfer" ? "From" : "Account", account_picker.element));
        if (transaction.kind === "transfer") {
            const to_picker = new Picker({
                list_options: list_options.filter((option: PickerOption) => option.value !== transaction.account_id),
                value: transaction.counter_account_id ?? "",
                label: "To",
                on_change: (value: string) => this.change(transaction, { counter_account_id: value, counter_amount: null }),
            });
            list.append(TransactionDetail.field(Icons.TRANSFER, "To", to_picker.element));
        }
        const when = Fields.input(TransactionDetail.local_value(transaction), "", transaction.has_time ? "datetime-local" : "date");
        when.classList.add("detail-when");
        when.addEventListener("change", () => {
            if (when.value === "") {
                return;
            }
            const moment = FinanceTime.read(when.value);
            this.change(transaction, { occurred_at: FinanceTime.iso(moment.date), has_time: moment.has_time });
        });
        list.append(TransactionDetail.field(Icons.CLOCK, "When", when));
        return list;
    }

    private tags(transaction: Transaction): HTMLElement {
        const document = this.board.client.document;
        const section = Dom.element("div", transaction.category_id === null && transaction.kind !== "correction" ? "detail-section is-missing" : "detail-section");
        const heading = Dom.element("div", "detail-heading");
        heading.append(Dom.icon(Icons.TAG, "detail-heading-icon"), Dom.element("span", "", "Tag"));
        const chips = Dom.element("div", "tag-chips");
        for (const category of document.list_categories) {
            const chip = Dom.element("button", category.id === transaction.category_id ? "tag-chip is-selected" : "tag-chip");
            chip.type = "button";
            chip.style.setProperty("--tag-color", category.color);
            chip.append(Dom.element("span", "color-dot"), Dom.element("span", "", category.name));
            chip.addEventListener("click", () => this.change(transaction, { category_id: category.id === transaction.category_id ? null : category.id }));
            chips.append(chip);
        }
        section.append(heading, chips);
        return section;
    }

    private people(transaction: Transaction): HTMLElement {
        const section = Dom.element("div", "detail-section");
        const heading = Dom.element("div", "detail-heading");
        heading.append(Dom.icon(Icons.USERS, "detail-heading-icon"), Dom.element("span", "", "With"));
        const chips = Dom.element("div", "person-chips");
        for (const participant of transaction.list_participants) {
            const chip = Dom.element("span", "person-chip");
            chip.append(PeoplePicker.avatar(participant), Dom.element("span", "person-name", participant.name));
            const remove = Dom.icon_button(Icons.CLOSE, `Remove ${participant.name}`, "token-remove");
            remove.addEventListener("click", () => this.change(transaction, {
                list_participants: transaction.list_participants.filter((candidate: Participant) => candidate !== participant),
            }));
            chip.append(remove);
            chips.append(chip);
        }
        const add = Dom.icon_button(Icons.PLUS, "Add someone", "icon-button person-add");
        add.addEventListener("click", () => {
            PeoplePicker.open(add, this.board.client.people, transaction.list_participants, (participant: Participant) => {
                this.change(transaction, { list_participants: [...transaction.list_participants, participant] });
            });
        });
        chips.append(add);
        section.append(heading, chips);
        return section;
    }

    private static field(icon: string, label: string, control: HTMLElement): HTMLElement {
        const row = Dom.element("div", "detail-field");
        const name = Dom.element("span", "detail-field-label");
        name.append(Dom.icon(icon, "detail-field-icon"), Dom.element("span", "", label));
        row.append(name, control);
        return row;
    }

    /**
     * @param account - an account
     * @returns the icon of its kind
     */
    static kind_icon(account: Account): string {
        return account.kind === "card" ? Icons.CARD : account.kind === "wallet" ? Icons.WALLET : Icons.BANK;
    }

    /**
     * @param category - a category, or undefined
     * @returns its color, or the untagged grey
     */
    static category_color(category: Category | undefined): string {
        return category?.color ?? "var(--untagged)";
    }

    private static local_value(transaction: Transaction): string {
        const date = FinanceTime.parse(transaction.occurred_at);
        const iso = FinanceTime.iso(date);
        return transaction.has_time ? iso.slice(0, 16) : iso.slice(0, 10);
    }
}
