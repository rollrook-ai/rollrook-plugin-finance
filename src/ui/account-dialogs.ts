import type { Account, AccountKind, CardNetwork, CardType, Transaction } from "../finance-model.js";
import { FinanceModel } from "../finance-model.js";
import { FinanceTime } from "../finance-time.js";
import { Money } from "../money.js";
import { Dom } from "./dom.js";
import { Fields, Picker, TokenField } from "./fields.js";
import type { FinanceBoard } from "./finance-board.js";
import { Icons } from "./icons.js";
import { Segmented } from "./segmented.js";
import { Sheet } from "./sheet.js";

/** The sheets for adding and editing an account and for correcting its balance. */
export class AccountDialogs {
    static readonly MAP_KIND_ICONS: Readonly<Record<AccountKind, string>> = {
        bank: Icons.BANK,
        card: Icons.CARD,
        wallet: Icons.WALLET,
    };

    static readonly MAP_KIND_TITLES: Readonly<Record<AccountKind, string>> = {
        bank: "Bank account",
        card: "Card",
        wallet: "Wallet",
    };

    static readonly MAP_NETWORK_TITLES: Readonly<Record<CardNetwork, string>> = {
        visa: "Visa",
        mastercard: "Mastercard",
        amex: "American Express",
        unionpay: "UnionPay",
        jcb: "JCB",
        discover: "Discover",
        other: "Other",
    };

    /**
     * Open the sheet for a new account or for changing one.
     *
     * @param board - the view's board
     * @param account - the account to change, or undefined for a new one
     * @param kind - the kind a new account starts as
     */
    static edit(board: FinanceBoard, account: Account | undefined, kind: AccountKind = "bank"): void {
        const document = board.client.document;
        let current_kind: AccountKind = account?.kind ?? kind;
        const body = Dom.element("div", "form");
        const kind_control = new Segmented({
            label: "Kind",
            list_choices: FinanceModel.LIST_ACCOUNT_KINDS.map((candidate: AccountKind) => ({ key: candidate, label: AccountDialogs.MAP_KIND_TITLES[candidate] })),
            class_name: "segmented form-segmented",
            on_select: (key: string) => {
                current_kind = FinanceModel.LIST_ACCOUNT_KINDS.find((candidate: AccountKind) => candidate === key) ?? "bank";
                kind_control.show(current_kind);
                arrange();
            },
        });
        kind_control.element.hidden = account !== undefined;
        const name = Fields.input(account?.name ?? "", "Everyday");
        const institution = Fields.input(account?.institution ?? "", "");
        const institution_row = Fields.row("Bank", institution);
        const number = Fields.input(account?.number ?? "", "");
        number.type = account === undefined ? "text" : "password";
        const reveal = Dom.icon_button(account === undefined ? Icons.EYE_OFF : Icons.EYE, "Show the number", "icon-button field-accessory");
        reveal.addEventListener("click", () => {
            const is_hidden = number.type === "password";
            number.type = is_hidden ? "text" : "password";
            reveal.innerHTML = is_hidden ? Icons.EYE_OFF : Icons.EYE;
            reveal.title = is_hidden ? "Hide the number" : "Show the number";
        });
        const number_box = Dom.element("div", "field-with-accessory");
        number_box.append(number, reveal);
        const number_row = Fields.row("Number", number_box);
        const currency = Fields.input(account?.currency ?? board.currency, "SGD");
        currency.maxLength = 3;
        currency.classList.add("is-short");
        const opening = Fields.number(account?.opening_balance ?? 0);
        const opening_date = Fields.input(account?.opening_date ?? FinanceTime.date_key(new Date()), "", "date");
        const list_banks = document.list_accounts.filter((candidate: Account) => candidate.kind === "bank" && candidate.id !== account?.id);
        const parent = new Picker({
            list_options: [{ value: "", label: "None" }, ...list_banks.map((bank: Account) => ({ value: bank.id, label: `${bank.institution === "" ? "" : `${bank.institution} `}${bank.name}`, icon: Icons.BANK }))],
            value: account?.parent_id ?? "",
            label: "Belongs to",
            on_change: () => undefined,
        });
        const network = new Picker({
            list_options: FinanceModel.LIST_CARD_NETWORKS.map((candidate: CardNetwork) => ({ value: candidate, label: AccountDialogs.MAP_NETWORK_TITLES[candidate] })),
            value: account?.card?.network ?? "visa",
            label: "Network",
            on_change: () => undefined,
        });
        let card_type: CardType = account?.card?.card_type ?? "credit";
        const card_type_control = new Segmented({
            label: "Card type",
            list_choices: [{ key: "credit", label: "Credit" }, { key: "debit", label: "Debit" }],
            class_name: "segmented form-segmented",
            on_select: (key: string) => {
                card_type = key === "debit" ? "debit" : "credit";
                card_type_control.show(card_type);
                arrange();
            },
        });
        const limit = Fields.number(account?.card?.credit_limit ?? null);
        const statement_day = Fields.number(account?.card?.statement_day ?? null, "1");
        const due_day = Fields.number(account?.card?.due_day ?? null, "1");
        const senders = new TokenField(account?.list_mail_senders ?? [], "alerts@bank.com");
        const card_group = Dom.element("div", "form-group");
        const credit_group = Dom.element("div", "form-pair");
        credit_group.append(Fields.row("Statement day", statement_day), Fields.row("Due day", due_day));
        const limit_row = Fields.row("Credit limit", limit);
        card_group.append(
            Fields.row("Network", network.element),
            Fields.row("Type", card_type_control.element),
            Fields.row("Belongs to", parent.element),
            limit_row,
            credit_group,
        );
        const money_pair = Dom.element("div", "form-pair");
        money_pair.append(Fields.row("Opening balance", opening), Fields.row("On", opening_date));
        body.append(
            kind_control.element,
            Fields.row("Name", name),
            institution_row,
            number_row,
            Fields.row("Currency", currency),
            money_pair,
            card_group,
            Fields.row("Mail from", senders.element, "is-tall"),
        );
        const arrange = (): void => {
            const label = institution_row.querySelector(".form-label");
            if (label !== null) {
                label.textContent = current_kind === "bank" ? "Bank" : current_kind === "card" ? "Issuer" : "Provider";
            }
            institution.placeholder = current_kind === "wallet" ? "PayPal" : "";
            card_group.hidden = current_kind !== "card";
            const is_credit = card_type === "credit";
            limit_row.hidden = !is_credit;
            credit_group.hidden = !is_credit;
            name.placeholder = current_kind === "card" ? "Rewards Visa" : current_kind === "wallet" ? "Wallet" : "Everyday";
        };
        kind_control.show(current_kind);
        card_type_control.show(card_type);
        arrange();
        Sheet.open({
            title: account === undefined ? "New account" : `Edit ${account.name}`,
            body,
            confirm_label: account === undefined ? "Add" : "Save",
            ...(account === undefined
                ? {}
                : {
                    extra: {
                        label: "Delete…",
                        is_destructive: true,
                        action: () => AccountDialogs.delete(board, account),
                    },
                }),
            on_confirm: () => {
                if (name.value.trim() === "") {
                    Fields.shake(name);
                    return false;
                }
                const code = currency.value.trim().toUpperCase();
                if (!Money.CURRENCY_PATTERN.test(code)) {
                    Fields.shake(currency);
                    return false;
                }
                const fields: Omit<Account, "id" | "fetch" | "is_archived"> = {
                    kind: current_kind,
                    name: name.value.trim(),
                    institution: institution.value.trim(),
                    number: number.value.trim(),
                    currency: code,
                    opening_balance: Fields.read_number(opening) ?? 0,
                    opening_date: opening_date.value === "" ? FinanceTime.date_key(new Date()) : opening_date.value,
                    parent_id: current_kind === "card" && parent.value !== "" ? parent.value : null,
                    card: current_kind === "card"
                        ? {
                            network: FinanceModel.LIST_CARD_NETWORKS.find((candidate: CardNetwork) => candidate === network.value) ?? "other",
                            card_type,
                            credit_limit: card_type === "credit" ? Fields.read_number(limit) : null,
                            statement_day: card_type === "credit" ? Fields.read_number(statement_day) : null,
                            due_day: card_type === "credit" ? Fields.read_number(due_day) : null,
                        }
                        : null,
                    list_mail_senders: senders.tokens,
                };
                if (account === undefined) {
                    const id = FinanceModel.new_id("account");
                    const is_sent = board.send({
                        kind: "add_account",
                        account: { ...fields, id, fetch: { last_message_at: null, last_run_at: null }, is_archived: false },
                    });
                    if (is_sent) {
                        board.select_account(id);
                    }
                    return is_sent;
                }
                return board.send({ kind: "update_account", id: account.id, changes: fields });
            },
        });
    }

    /**
     * Open the sheet correcting an account's balance, which records the difference as a correction.
     *
     * @param board - the view's board
     * @param account - the account
     */
    static adjust(board: FinanceBoard, account: Account): void {
        const balance = FinanceModel.balance(board.client.document, account);
        const body = Dom.element("div", "form");
        const now_row = Dom.element("div", "adjust-now");
        now_row.append(Dom.element("span", "adjust-now-label", "Now"), Dom.element("span", "adjust-now-value", Money.format(balance, account.currency)));
        const target = Fields.number(balance);
        const note = Fields.input("", "Matched the bank's app");
        const change = Dom.element("div", "adjust-change");
        const update = (): void => {
            const value = Fields.read_number(target);
            const difference = value === null ? 0 : Money.round(value - balance, account.currency);
            change.textContent = difference === 0 ? "" : Money.format(difference, account.currency, { is_signed: true });
            change.classList.toggle("is-up", difference > 0);
        };
        target.addEventListener("input", update);
        const target_box = Dom.element("div", "field-with-accessory");
        target_box.append(target, change);
        body.append(now_row, Fields.row("New balance", target_box), Fields.row("Note", note));
        Sheet.open({
            title: `Correct ${account.name}`,
            body,
            confirm_label: "Correct",
            width: 360,
            on_confirm: () => {
                const value = Fields.read_number(target);
                if (value === null) {
                    Fields.shake(target);
                    return false;
                }
                const difference = Money.round(value - balance, account.currency);
                if (difference === 0) {
                    return true;
                }
                const now = FinanceTime.iso(new Date());
                const transaction: Transaction = {
                    id: FinanceModel.new_id("transaction"),
                    account_id: account.id,
                    kind: "correction",
                    amount: difference,
                    occurred_at: now,
                    has_time: true,
                    merchant: "",
                    note: note.value.trim(),
                    category_id: null,
                    list_participants: [],
                    counter_account_id: null,
                    counter_amount: null,
                    source: "manual",
                    message_id: null,
                    created_at: now,
                    updated_at: now,
                };
                return board.send({ kind: "add_transactions", list_transactions: [transaction] });
            },
        });
        update();
    }

    private static delete(board: FinanceBoard, account: Account): void {
        const document = board.client.document;
        const list_cards = FinanceModel.cards_of(document, account.id);
        const set_ids = new Set([account.id, ...list_cards.map((card: Account) => card.id)]);
        const count = document.list_transactions.filter((transaction: Transaction) => set_ids.has(transaction.account_id)).length;
        Sheet.confirm({
            title: `Delete ${account.name}?`,
            message: `Its ${count} ${count === 1 ? "transaction goes" : "transactions go"} with it${list_cards.length === 0 ? "" : `, and its ${list_cards.length === 1 ? "card" : "cards"}`}. Archive it instead to keep its history.`,
            confirm_label: "Delete",
            is_destructive: true,
        }).then((is_confirmed: boolean) => {
            if (is_confirmed && board.send({ kind: "delete_account", id: account.id, trash_id: FinanceModel.new_id("trash") })) {
                board.select_account(null);
            }
        }, (err: unknown) => console.error(err));
    }
}
