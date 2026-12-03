import type { Account, FinanceDocument } from "./finance-model.js";
import { FinanceModel } from "./finance-model.js";
import type { FetchInterval, FetchState } from "./finance-sync.js";
import { FinanceTime } from "./finance-time.js";
import { Money } from "./money.js";

/** One account to read mail for, as `fetch_plan` gives it to Raven. */
export interface FetchPlanAccount {
    account_id: string;
    name: string;
    kind: string;
    institution: string;
    currency: string;
    /** The last digits of its number, which notifications quote. */
    last_digits: string;
    /** The cards under it, whose notifications may come from the same senders. */
    list_cards: { account_id: string; name: string; last_digits: string }[];
    list_senders: string[];
    /** Read mail received at or after this moment. */
    since: string;
}

/**
 * Reading the accounts' notification mail through Raven: which accounts and
 * from when, the steps Raven follows, the prompt the background view sends
 * on its schedule or when the user asks, and when the next read is due.
 */
export class MailFetch {
    /** How far back the first read of an account goes. */
    static readonly FIRST_READ_DAYS = 30;

    /** Mail is read again from a little before the newest message read, so one that arrived late is not missed. */
    static readonly OVERLAP_HOURS = 6;

    /** The longest a read may run before it is given up. */
    static readonly RUN_LIMIT_MS = 20 * 60_000;

    /** The tool names as the assistant calls them: the plugin's id `rollrook.finance` gives the prefix `finance`. */
    static readonly TOOL_PREFIX = "finance_";

    static readonly MAP_INTERVAL_MS: Readonly<Record<FetchInterval, number | null>> = {
        off: null,
        hourly: 3_600_000,
        every_6_hours: 6 * 3_600_000,
        daily: 24 * 3_600_000,
    };

    /** What Raven does with the plan, in order. */
    static readonly LIST_STEPS = [
        "For each account, call search_mail once per sender with from set to the sender and after set to the account's since, limit 50. Search all mail accounts; leave folder out.",
        "Read each message found with read_mail. Notifications differ by institution; read what the message says, whatever its layout or language.",
        "Find every transaction the message reports: card charges, purchases, payments, transfers, top-ups, withdrawals, refunds, salary and other money received, a card's bill paid. Skip one-time passcodes, adverts, declined or reversed attempts, reminders and statements that only total what was already reported.",
        "Pick the account each belongs to by the last digits the message quotes; a card's charge goes to the card, not the bank account above it.",
        "Record them with record_transactions, one call per account, each with the message's id as message_id, the time the transaction happened (else the message's time), the amount as a positive number, the kind, the merchant, and a category and a short note when the message makes them plain. A payment from a bank account to one of the user's own cards or wallets is a transfer with to_account; record it once. It skips what was recorded before, so reading a message twice is safe.",
        "Then call mark_fetched for every account in the plan with through set to the time of the newest message read for it, also when it held no transaction.",
        "Answer in one short line: how many transactions were added for each account, or that there was nothing new.",
    ];

    /**
     * @param document - the document
     * @param now - the current moment
     * @returns the accounts with mail senders, each with the moment to read from
     */
    static plan(document: FinanceDocument, now: Date): FetchPlanAccount[] {
        return document.list_accounts
            .filter((account: Account) => !account.is_archived && account.list_mail_senders.length > 0)
            .map((account: Account) => ({
                account_id: account.id,
                name: account.name,
                kind: account.kind,
                institution: account.institution,
                currency: account.currency,
                last_digits: Money.last_digits(account.number),
                list_cards: FinanceModel.cards_of(document, account.id)
                    .filter((card: Account) => !card.is_archived)
                    .map((card: Account) => ({ account_id: card.id, name: card.name, last_digits: Money.last_digits(card.number) })),
                list_senders: account.list_mail_senders,
                since: MailFetch.since(account, now),
            }));
    }

    /**
     * @param account - an account
     * @param now - the current moment
     * @returns the moment its mail is read from: a little before the newest message read, or a month back on the first read
     */
    static since(account: Account, now: Date): string {
        if (account.fetch.last_message_at !== null) {
            const last = FinanceTime.parse(account.fetch.last_message_at);
            return FinanceTime.iso(new Date(last.getTime() - MailFetch.OVERLAP_HOURS * FinanceTime.HOUR_MS));
        }
        const first = FinanceTime.add_days(now, -MailFetch.FIRST_READ_DAYS);
        const opening = FinanceTime.day_start(account.opening_date);
        return FinanceTime.iso(opening > first ? opening : first);
    }

    /**
     * @returns what the background view asks Raven to do
     */
    static prompt(): string {
        const tool = (name: string): string => `${MailFetch.TOOL_PREFIX}${name}`;
        return [
            "Read my new bank, card and wallet notification mail into the Finance plugin.",
            "",
            `Call ${tool("fetch_plan")} first: it lists each account to read, the senders its mail comes from, the moment to read from, and the steps to follow. Follow them, recording with ${tool("record_transactions")} and finishing with ${tool("mark_fetched")}. Read only the mail the plan names; do not change anything else.`,
        ].join("\n");
    }

    /**
     * @param state - where the reading of mail stands
     * @param interval - how often it runs by itself
     * @param now - the current moment
     * @returns whether a read should start now
     */
    static is_due(state: FetchState, interval: FetchInterval, now: Date): boolean {
        const interval_ms = MailFetch.MAP_INTERVAL_MS[interval];
        if (interval_ms === null || state.status === "running") {
            return false;
        }
        if (state.started_at === null) {
            return true;
        }
        return now.getTime() - FinanceTime.parse(state.started_at).getTime() >= interval_ms;
    }

    /**
     * @param state - where the reading of mail stands
     * @param now - the current moment
     * @returns whether a read marked running has run too long to be still going, as after a relaunch
     */
    static is_stale(state: FetchState, now: Date): boolean {
        return state.status === "running"
            && state.started_at !== null
            && now.getTime() - FinanceTime.parse(state.started_at).getTime() > MailFetch.RUN_LIMIT_MS;
    }

    /**
     * @param answer - Raven's answer
     * @returns its last line that says something, for the fetch button's tooltip
     */
    static summary(answer: string): string {
        const list_lines = answer.split("\n").map((line: string) => line.trim()).filter((line: string) => line !== "");
        return list_lines[list_lines.length - 1] ?? "";
    }
}
