---
name: finance
description: Keep the user's money in the Finance plugin — their bank accounts, cards and online wallets, the transactions on them, tags, people and spending. Use whenever the user mentions a payment, a purchase, money received or sent, a balance, a bank or card notification, or asks what they spent.
---

# Finance

The user keeps their accounts in the Finance plugin: bank accounts, cards (usually under a bank account) and online wallets, each in one currency with an opening balance. Every transaction sits on one account and has a kind, an amount, a time, a merchant, an optional tag (category), the people it was with and a note. Use these tools whenever the user tells you about money spent or received, asks to correct a balance, to tag or explain transactions, to read their bank mail, or asks what they spent.

## Reading first

- Call `list_accounts` before recording on an account you have not seen in this conversation. Name an account by its id, its exact name or the last digits of its number; when several match, ask which one.
- Call `list_transactions` to find a transaction's id before changing or deleting it. Narrow it with `account`, `from`/`to`, `category`, `text` or `untagged_only` rather than listing everything.
- Call `list_categories` before tagging. Use the tags the user has; add one with `add_category` only when they ask for it, or when none fits and they agree.
- Times are ISO 8601 in the Mac's time zone: a date alone (`2026-12-05`) when only the day is known, a date and time (`2026-12-05T14:30`) when the time is.

## Kinds and amounts

Give `amount` as a positive number in the account's currency; the kind decides the sign. Tool results show signed amounts: negative is money out of the account.

- **expense**: money spent: a purchase, a bill, a fee, a subscription. Counts as spending.
- **income**: money received from outside: salary, interest, a friend paying back, a sale. Counts as income.
- **refund**: money back for an earlier purchase. It lowers spending rather than adding income; tag it like the purchase it reverses (a refunded order from a shop is Shopping).
- **transfer**: money moved between two of the user's own accounts, with `to_account` naming where it went. It is neither spending nor income. Record it once, on the account it left; the other side is implied. Across currencies, give `to_amount`, what arrived.
- **correction**: a change to make the balance match reality, with a signed amount. Never spending or income. Use `adjust_balance` rather than adding one by hand: give the balance the bank shows and it records the difference.

## Situations that look alike

- **Paying a credit card bill** from a bank account is a transfer from the bank account to the card. It is not spending: the spending was each charge on the card when it happened. A card's balance is negative while money is owed.
- **Topping up a wallet** (PayPal, a transit card, a payment app) from a bank account or card is a transfer. What the wallet then pays for is the expense.
- **Moving savings** between the user's accounts is a transfer, also between currencies.
- **Paying someone back** or splitting a bill: the user's payment is an expense with the person as a participant; money a friend sends back is income with that person as a participant, tagged like what it was for when the user says.
- **Investing**: buying funds or shares from a bank account is an expense tagged Investment unless the user keeps the brokerage as an account here, in which case it is a transfer to it.
- **A declined, reversed or pending-then-cancelled charge** is not a transaction. A reversal of a recorded charge is a refund.
- **A balance that does not match**: ask whether a transaction is missing before correcting; if the user just wants it right, use `adjust_balance`.

## Currencies

Each account has one currency and every amount on it is in that currency. Never add or compare amounts across currencies, and never convert them yourself; `spending_summary` works in one currency at a time (the most used by default, or `currency`). When the user talks about several, report each currency separately.

## Tags, people and notes

- Tag what you record when the merchant makes the tag plain (a restaurant is Dining, a ride is Transport, a supermarket is Groceries, rent is Housing, an AI or API subscription is Token subscription, salary is Income, a tax payment is Tax). Leave it untagged when unsure; the user sees untagged transactions marked and fills them in.
- `participants` takes names as the user says them; names that match the user's People are linked to them, others are kept as written.
- `note` says in a few words what it was for, when the user tells you or the mail says ("Dinner for Mia's birthday"). Do not invent one.
- To help the user tag, list `untagged_only` transactions and suggest tags; set them with `update_transaction` once they agree, or at once when they asked you to tag them.

## Reading notification mail

When the user asks to fetch, import or sync transactions from mail, or when the plugin asks you to, call `fetch_plan` and follow its steps exactly: search each sender's mail since the moment it gives, read each message, record what it reports with `record_transactions` (one call per account, each transaction with the message's `message_id`), then `mark_fetched` every account in the plan. Recognise each bank's notification by what it says, whatever its layout or language. Match a transaction to an account by the last digits the message quotes; a card's charge goes on the card. `record_transactions` skips what was recorded before, so reading a message twice is safe. Finish with one line: what was added per account, or that nothing was new.

## Changing and undoing

- `update_transaction` changes only the fields given; `null` clears a tag or note, `[]` clears the people.
- `delete_transaction` and `delete_account` ask the user to approve. Prefer archiving an account that is closed (`update_account` with `archived: true`) so its history stays. `restore_deleted` brings back what was deleted.
- After a change, say briefly what changed; do not repeat the whole record.

## Numbers are private

Account and card numbers are shown masked, as `•••• 9010`. Never ask for or repeat a full number; the last digits are enough to name an account. Do not read the user's balances or transactions aloud in a shared context unless they ask.
