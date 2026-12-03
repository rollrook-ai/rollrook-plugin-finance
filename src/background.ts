import { assistant } from "@rollrook-ai/sdk";
import type { JsonObject } from "@rollrook-ai/sdk";
import manifest from "../rollrook-plugin.json";
import { FinanceModel } from "./finance-model.js";
import type { FinanceDocument } from "./finance-model.js";
import { FinanceStore } from "./finance-store.js";
import { FinanceTools } from "./finance-tools.js";
import { MailFetchRunner } from "./mail-fetch-runner.js";

let initial: () => FinanceDocument = () => FinanceModel.initial();

if (import.meta.env.DEV) {
    const { MockHost } = await import("@rollrook-ai/sdk/mock");
    MockHost.install({ manifest });
    const { DemoData } = await import("./demo-data.js");
    initial = () => DemoData.document(new Date());
}

/**
 * The hidden page RollRook keeps loaded: it owns the accounts and their
 * transactions, answers the assistant's tools, and reads the accounts' mail
 * through Raven on its schedule.
 */
class FinanceBackground {
    private readonly store = new FinanceStore(initial);
    private readonly tools = new FinanceTools(this.store);
    private readonly runner = new MailFetchRunner(this.store);

    async start(): Promise<void> {
        for (const name of FinanceTools.LIST_TOOLS) {
            const run = (input: JsonObject) => this.tools.run(name, input);
            assistant.tool(name, FinanceTools.LIST_CONFIRMED_TOOLS.includes(name)
                ? { run, preview: (input: JsonObject) => this.tools.preview(name, input) }
                : { run });
        }
        await this.store.start();
        await this.runner.start();
    }
}

new FinanceBackground().start().catch((err: unknown) => console.error(err));
