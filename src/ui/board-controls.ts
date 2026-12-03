import type { Account } from "../finance-model.js";
import { FinanceTime } from "../finance-time.js";
import type { PeriodUnit } from "../finance-time.js";
import { Dom } from "./dom.js";
import { Picker } from "./fields.js";
import type { FinanceBoard } from "./finance-board.js";
import { Icons } from "./icons.js";
import { Segmented } from "./segmented.js";

/** A control in a view's header, redrawn when the board changes. */
export interface BoardControl {
    readonly element: HTMLElement;
    render(): void;
}

/** The controls the page and the dock share: the period, the currency, and reading mail. */
export class BoardControls {
    static readonly MAP_UNIT_TITLES: Readonly<Record<PeriodUnit, string>> = {
        day: "Day",
        week: "Week",
        month: "Month",
    };

    /**
     * @param board - the view's board
     * @returns day, week or month
     */
    static unit(board: FinanceBoard): BoardControl {
        const control = new Segmented({
            label: "Period",
            list_choices: FinanceTime.LIST_UNITS.map((unit: PeriodUnit) => ({ key: unit, label: BoardControls.MAP_UNIT_TITLES[unit] })),
            class_name: "segmented",
            on_select: (key: string) => board.select_unit(FinanceTime.LIST_UNITS.find((unit: PeriodUnit) => unit === key) ?? "month"),
        });
        return {
            element: control.element,
            render: () => control.show(board.unit),
        };
    }

    /**
     * @param board - the view's board
     * @returns the period's title between buttons to the one before and after
     */
    static period(board: FinanceBoard): BoardControl {
        const element = Dom.element("div", "period-nav");
        const previous = Dom.icon_button(Icons.CHEVRON_LEFT, "Earlier", "icon-button");
        const next = Dom.icon_button(Icons.CHEVRON_RIGHT, "Later", "icon-button");
        const title = Dom.element("button", "period-title");
        title.type = "button";
        previous.addEventListener("click", () => board.shift(-1));
        next.addEventListener("click", () => board.shift(1));
        title.addEventListener("click", () => board.go_to_today());
        element.append(previous, title, next);
        let shown = "";
        return {
            element,
            render: () => {
                const text = FinanceTime.title(board.period, new Date());
                if (text !== shown) {
                    const is_later = shown !== "" && board.period.start.getTime() > (Number(title.dataset["start"]) || 0);
                    shown = text;
                    title.dataset["start"] = String(board.period.start.getTime());
                    const label = Dom.element("span", "period-label", text);
                    if (!Dom.is_reduced_motion() && title.childElementCount > 0) {
                        label.classList.add(is_later ? "is-from-right" : "is-from-left");
                    }
                    title.replaceChildren(label);
                }
                title.title = board.is_current_period ? "" : "Go to today";
                next.disabled = board.is_current_period;
            },
        };
    }

    /**
     * @param board - the view's board
     * @returns a picker of the currency the statistics are in, shown when there are several and no account is picked
     */
    static currency(board: FinanceBoard): BoardControl {
        const picker = new Picker({
            list_options: [],
            value: board.currency,
            label: "Currency",
            on_change: (value: string) => {
                board.chosen_currency = value;
                board.changed();
            },
        });
        picker.element.classList.add("currency-picker");
        return {
            element: picker.element,
            render: () => {
                const list_currencies = board.currencies;
                picker.element.hidden = list_currencies.length < 2 || board.account_id !== null;
                picker.show(board.currency, list_currencies.map((currency: string) => ({ value: currency, label: currency })));
            },
        };
    }

    /**
     * @param board - the view's board
     * @param is_icon_only - whether the button shows only its icon
     * @returns the button that reads the accounts' mail now, spinning while it runs
     */
    static fetch(board: FinanceBoard, is_icon_only: boolean): BoardControl {
        const button = Dom.element("button", is_icon_only ? "toolbar-button fetch-button is-icon-only" : "toolbar-button fetch-button");
        button.type = "button";
        const icon = Dom.icon(Icons.REFRESH, "toolbar-icon fetch-icon");
        button.append(icon);
        if (!is_icon_only) {
            button.append(Dom.element("span", "", "Fetch"));
        }
        button.setAttribute("aria-label", "Read new transactions from mail");
        button.addEventListener("click", () => {
            if (board.client.fetch_state.status !== "running") {
                board.client.fetch_now();
            }
        });
        return {
            element: button,
            render: () => {
                const state = board.client.fetch_state;
                const has_senders = board.client.document.list_accounts.some((account: Account) => account.list_mail_senders.length > 0 && !account.is_archived);
                button.classList.toggle("is-running", state.status === "running");
                button.classList.toggle("is-failed", state.status === "failed");
                button.disabled = !has_senders;
                button.title = BoardControls.fetch_tooltip(board, has_senders);
            },
        };
    }

    private static fetch_tooltip(board: FinanceBoard, has_senders: boolean): string {
        const state = board.client.fetch_state;
        if (!has_senders) {
            return "Add the addresses an account's mail comes from to read it";
        }
        if (state.status === "running") {
            return "Reading mail…";
        }
        const when = state.finished_at === null ? "" : FinanceTime.short(FinanceTime.parse(state.finished_at), true);
        if (state.status === "failed") {
            return `Reading mail failed${when === "" ? "" : ` ${when}`}: ${state.message}`;
        }
        if (state.message !== "") {
            return `${when === "" ? "" : `${when}: `}${state.message}`;
        }
        return "Read new transactions from mail";
    }
}
