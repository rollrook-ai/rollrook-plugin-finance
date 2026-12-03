# rollrook-plugin-finance

Finance for RollRook: your bank accounts, cards and online wallets in one place, with the transactions read from their notification mail by the assistant, tagged, linked to the people they were with, and drawn as charts by day, week and month. It is for anyone who wants to see where their money goes without typing every payment in, and installs from RollRook's plugin market as `rollrook.finance`.

![The overview of a month, all accounts](screenshots/overview-light.png)

![The overview in the dark theme](screenshots/overview-dark.png)

![A credit card picked, with its limit and spending](screenshots/card-dark.png)

![The transactions, one open to tag and add people](screenshots/transactions-light.png)

<p>
  <img src="screenshots/dock-light.png" alt="The dock" width="300">
  <img src="screenshots/dock-dark.png" alt="The dock in the dark theme" width="300">
</p>

## Usage

Add an account with the addresses its bank's notifications come from, and press Fetch, or let it read on the schedule set in Settings. Ask the assistant things like "what did I spend on dining this month", "tag yesterday's dinner with Mia" or "my Everyday balance is 8,120.40".

The plugin asks to talk to the assistant, which reads the mail through the mail accounts you allowed it, and to see your people, so transactions can name who they were with. Account and card numbers stay in the plugin's own storage and show masked.

To build it:

    npm install
    npm run dev          # the views in a browser, against the SDK's mock host and made-up demo accounts
    npm test
    npm run build        # dist/, the plugin folder RollRook loads
    npm run pack         # rollrook.finance-1.0.0.rrplugin
    npm run screenshots  # screenshots/, rendered from the demo in a headless browser

It depends on [@rollrook-ai/sdk](https://github.com/rollrook-ai/rollrook-sdk) and its command line through `file:../rollrook-sdk/...`, so a checkout of the SDK must sit beside this one. See the SDK's [protocol](https://github.com/rollrook-ai/rollrook-sdk/blob/main/docs/protocol.md) for how views and the assistant's tools work.
