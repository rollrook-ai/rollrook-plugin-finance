import type { Account, AccountKind, FinanceDocument } from "../finance-model.js";
import { FinanceModel } from "../finance-model.js";
import { FinanceStats } from "../finance-stats.js";
import { Money } from "../money.js";
import { AccountDialogs } from "./account-dialogs.js";
import { Dom } from "./dom.js";
import type { FinanceBoard } from "./finance-board.js";
import { Icons } from "./icons.js";
import { Menu } from "./menu.js";

/**
 * The page's column of accounts: the net balance, every bank account with
 * its cards under it, the wallets, and the archived ones folded away. A
 * click picks an account for the statistics and the list.
 */
export class AccountList {
    private readonly board: FinanceBoard;
    private readonly host: HTMLElement;
    private is_showing_archived = false;
    private rendered_key = "";

    /**
     * @param board - the view's board
     * @param host - the column
     */
    constructor(board: FinanceBoard, host: HTMLElement) {
        this.board = board;
        this.host = host;
        this.host.classList.add("account-column");
    }

    /** Draw the column. */
    render(): void {
        const document = this.board.client.document;
        const key = `${document.revision}|${this.board.account_id ?? ""}|${this.is_showing_archived}|${this.board.currency}`;
        if (key === this.rendered_key) {
            return;
        }
        this.rendered_key = key;
        const scroller = Dom.element("div", "account-scroller");
        scroller.append(this.net_worth(document));
        const all = this.item(undefined, document);
        scroller.append(all);
        const list_active = document.list_accounts.filter((account: Account) => !account.is_archived);
        const list_banks = list_active.filter((account: Account) => account.kind === "bank");
        const list_loose_cards = list_active.filter((account: Account) => account.kind === "card" && (account.parent_id === null || FinanceModel.account(document, account.parent_id)?.is_archived !== false));
        const list_wallets = list_active.filter((account: Account) => account.kind === "wallet");
        if (list_banks.length > 0) {
            scroller.append(Dom.element("div", "account-heading", "Banks"));
            for (const bank of list_banks) {
                scroller.append(this.item(bank, document));
                for (const card of FinanceModel.cards_of(document, bank.id).filter((candidate: Account) => !candidate.is_archived)) {
                    scroller.append(this.item(card, document, true));
                }
            }
        }
        if (list_loose_cards.length > 0) {
            scroller.append(Dom.element("div", "account-heading", "Cards"));
            for (const card of list_loose_cards) {
                scroller.append(this.item(card, document));
            }
        }
        if (list_wallets.length > 0) {
            scroller.append(Dom.element("div", "account-heading", "Wallets"));
            for (const wallet of list_wallets) {
                scroller.append(this.item(wallet, document));
            }
        }
        const list_archived = document.list_accounts.filter((account: Account) => account.is_archived);
        if (list_archived.length > 0) {
            const toggle = Dom.element("button", "account-heading is-toggle");
            toggle.type = "button";
            toggle.setAttribute("aria-expanded", String(this.is_showing_archived));
            toggle.append(Dom.icon(Icons.CHEVRON_RIGHT, "fold-icon"), Dom.element("span", "", `Archived · ${list_archived.length}`));
            toggle.addEventListener("click", () => {
                this.is_showing_archived = !this.is_showing_archived;
                this.render();
            });
            scroller.append(toggle);
            if (this.is_showing_archived) {
                for (const account of list_archived) {
                    scroller.append(this.item(account, document));
                }
            }
        }
        const footer = Dom.element("div", "account-footer");
        const add = Dom.element("button", "add-account");
        add.type = "button";
        add.append(Dom.icon(Icons.PLUS, "add-account-icon"), Dom.element("span", "", "Add account"));
        add.addEventListener("click", () => {
            Menu.open({ element: add }, (["bank", "card", "wallet"] as const).map((kind: AccountKind) => ({
                kind: "item" as const,
                label: AccountDialogs.MAP_KIND_TITLES[kind],
                icon: AccountDialogs.MAP_KIND_ICONS[kind],
                action: () => AccountDialogs.edit(this.board, undefined, kind),
            })));
        });
        footer.append(add);
        this.host.replaceChildren(scroller, footer);
    }

    private net_worth(document: FinanceDocument): HTMLElement {
        const block = Dom.element("div", "net-worth");
        block.append(Dom.element("div", "net-worth-label", "Net balance"));
        const list_currencies = FinanceStats.currencies(document);
        const main = list_currencies[0] ?? Money.DEFAULT_CURRENCY;
        const total = FinanceStats.total_balance(document, document.list_accounts.filter((account: Account) => account.currency === main));
        block.append(Dom.element("div", "net-worth-value", Money.format(total, main)));
        for (const currency of list_currencies.slice(1)) {
            const other = FinanceStats.total_balance(document, document.list_accounts.filter((account: Account) => account.currency === currency));
            block.append(Dom.element("div", "net-worth-other", Money.format(other, currency)));
        }
        return block;
    }

    private item(account: Account | undefined, document: FinanceDocument, is_nested = false): HTMLElement {
        const is_current = (account?.id ?? null) === this.board.account_id;
        const item = Dom.element("button", "account-item");
        item.type = "button";
        item.classList.toggle("is-current", is_current);
        item.classList.toggle("is-nested", is_nested);
        item.classList.toggle("is-archived", account?.is_archived === true);
        const icon = account === undefined ? Icons.GRID : AccountDialogs.MAP_KIND_ICONS[account.kind];
        item.append(Dom.icon(icon, "account-icon"));
        const text = Dom.element("span", "account-text");
        text.append(Dom.element("span", "account-name", account?.name ?? "All accounts"));
        if (account !== undefined) {
            const last = Money.last_digits(account.number);
            const detail = [is_nested ? "" : account.institution, last === "" ? "" : `${Money.MASK_DOTS} ${last}`].filter((part: string) => part !== "").join(" · ");
            if (detail !== "") {
                text.append(Dom.element("span", "account-detail", detail));
            }
        }
        item.append(text);
        if (account !== undefined) {
            const balance = FinanceModel.balance(document, account);
            const value = Dom.element("span", balance < 0 ? "account-balance is-negative" : "account-balance", Money.format(balance, account.currency).replace("-", "−"));
            item.append(value);
            item.addEventListener("contextmenu", (event: MouseEvent) => {
                event.preventDefault();
                Menu.open({ x: event.clientX, y: event.clientY }, [
                    { kind: "item", label: "Edit…", icon: Icons.PENCIL, action: () => AccountDialogs.edit(this.board, account) },
                    { kind: "item", label: "Correct balance…", icon: Icons.SCALE, action: () => AccountDialogs.adjust(this.board, account) },
                    { kind: "separator" },
                    {
                        kind: "item",
                        label: account.is_archived ? "Unarchive" : "Archive",
                        icon: Icons.ARCHIVE,
                        action: () => this.board.send({ kind: "update_account", id: account.id, changes: { is_archived: !account.is_archived } }),
                    },
                ]);
            });
        }
        item.addEventListener("click", () => this.board.select_account(account?.id ?? null));
        return item;
    }
}
