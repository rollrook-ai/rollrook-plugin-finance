import { RollRookError, events, raven, storage } from "@rollrook-ai/sdk";
import type { PluginMessage } from "@rollrook-ai/sdk";
import type { FinanceStore } from "./finance-store.js";
import type { FetchState } from "./finance-sync.js";
import { FinanceSync } from "./finance-sync.js";
import { FinanceTime } from "./finance-time.js";
import { MailFetch } from "./mail-fetch.js";

/**
 * Runs the reading of mail in the background view: on the schedule the
 * settings choose and whenever a view asks, it sends Raven the prompt, waits
 * for the turn to end, and keeps and broadcasts where it stands.
 */
export class MailFetchRunner {
    /** How often the schedule is checked. */
    static readonly CHECK_INTERVAL_MS = 5 * 60_000;

    /** The first check after the page loads, so a read due while RollRook was closed starts soon. */
    static readonly FIRST_CHECK_MS = 30_000;

    private state: FetchState = { ...FinanceSync.IDLE_FETCH };
    private readonly store: FinanceStore;

    /**
     * @param store - the background view's store
     */
    constructor(store: FinanceStore) {
        this.store = store;
    }

    /** Read where the last read stood and start following the schedule and the views. */
    async start(): Promise<void> {
        this.state = FinanceSync.fetch_state(await storage.get(FinanceSync.FETCH_STATE_KEY));
        if (MailFetch.is_stale(this.state, this.store.now())) {
            await this.save({ ...this.state, status: "idle", finished_at: FinanceTime.iso(this.store.now()) });
        }
        events.on("message", (message: PluginMessage) => {
            const sync = FinanceSync.receive(message);
            if (sync?.type === "fetch") {
                this.run().catch((err: unknown) => console.error(err));
            } else if (sync?.type === "hello") {
                FinanceSync.send({ type: "fetch_state", state: this.state }).catch((err: unknown) => console.error(err));
            }
        });
        setTimeout(() => this.check(), MailFetchRunner.FIRST_CHECK_MS);
        setInterval(() => this.check(), MailFetchRunner.CHECK_INTERVAL_MS);
        await FinanceSync.send({ type: "fetch_state", state: this.state });
    }

    /** Read the accounts' mail now, unless a read is running already. */
    async run(): Promise<void> {
        if (this.state.status === "running") {
            return;
        }
        const now = this.store.now();
        if (MailFetch.plan(this.store.document(), now).length === 0) {
            await this.save({
                ...this.state,
                status: "failed",
                finished_at: FinanceTime.iso(now),
                message: "No account names the senders of its mail yet",
            });
            return;
        }
        await this.save({ status: "running", started_at: FinanceTime.iso(now), finished_at: null, message: "", conversation_id: null });
        let finished: FetchState = { ...this.state, status: "failed", message: "The read stopped" };
        try {
            const conversation_id = await raven.ask(MailFetch.prompt());
            await this.save({ ...this.state, conversation_id });
            const answer = await raven.wait(conversation_id, { signal: AbortSignal.timeout(MailFetch.RUN_LIMIT_MS) });
            finished = { ...this.state, status: "idle", message: MailFetch.summary(answer.answer) };
        } catch (err: unknown) {
            if (err instanceof RollRookError) {
                finished = { ...this.state, status: "failed", message: err.message };
            } else if (err instanceof DOMException && err.name === "TimeoutError") {
                finished = { ...this.state, status: "failed", message: "Reading mail took too long" };
            } else {
                throw err;
            }
        } finally {
            await this.save({ ...finished, finished_at: FinanceTime.iso(this.store.now()) });
        }
    }

    private check(): void {
        const now = this.store.now();
        if (
            MailFetch.is_due(this.state, this.store.settings.fetch_interval, now)
            && MailFetch.plan(this.store.document(), now).length > 0
        ) {
            this.run().catch((err: unknown) => console.error(err));
        }
    }

    private async save(state: FetchState): Promise<void> {
        this.state = state;
        await storage.set(FinanceSync.FETCH_STATE_KEY, { ...state });
        await FinanceSync.send({ type: "fetch_state", state });
    }
}
