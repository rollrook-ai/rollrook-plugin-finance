import { PermissionError, UnknownMethodError, events, people } from "@rollrook-ai/sdk";
import type { Person, PluginMessage } from "@rollrook-ai/sdk";
import { FinanceError } from "./finance-error.js";
import type { FinanceDocument, FinanceOp } from "./finance-model.js";
import { FinanceModel } from "./finance-model.js";
import type { FetchState } from "./finance-sync.js";
import { FinanceSync } from "./finance-sync.js";

/** A change sent to the background view and not yet confirmed. */
export interface PendingOp {
    op_id: string;
    op: FinanceOp;
}

/**
 * A view's copy of the finance document. It shows each change at once,
 * sends it to the background view, and takes every state the background
 * view broadcasts, replaying on top the changes it has not confirmed yet; a
 * change it refuses is dropped and reported. It also follows the reading of
 * mail and keeps the user's people for the participant picker.
 */
export class FinanceClient {
    private confirmed: FinanceDocument = FinanceModel.empty();
    private shown: FinanceDocument = FinanceModel.empty();
    private list_pending: PendingOp[] = [];
    private fetch: FetchState = { ...FinanceSync.IDLE_FETCH };
    private list_people: Person[] = [];
    private has_state = false;
    private readonly set_listeners = new Set<() => void>();
    private readonly on_refused: (message: string) => void;

    /**
     * @param on_refused - called with the reason when the background view refuses a change
     */
    constructor(on_refused: (message: string) => void) {
        this.on_refused = on_refused;
    }

    /** Read the file and the people, and follow the background view. */
    async start(): Promise<void> {
        events.on("message", (message: PluginMessage) => this.receive(message));
        const stored = await FinanceSync.read().catch((err: unknown) => {
            console.error(err);
            return undefined;
        });
        if (stored !== undefined && stored.revision >= this.confirmed.revision) {
            this.confirmed = stored;
            this.has_state = true;
            this.rebase();
        }
        await FinanceSync.send({ type: "hello" });
        await this.read_people();
    }

    /** The document as the view shows it, unconfirmed changes included. */
    get document(): FinanceDocument {
        return this.shown;
    }

    /** Whether any state has arrived yet. */
    get is_ready(): boolean {
        return this.has_state;
    }

    /** Where the reading of mail stands. */
    get fetch_state(): FetchState {
        return this.fetch;
    }

    /** The people the user set down, for picking participants. */
    get people(): readonly Person[] {
        return this.list_people;
    }

    /**
     * @param listener - called after every change
     * @returns a function that removes it
     */
    listen(listener: () => void): () => void {
        this.set_listeners.add(listener);
        return () => this.set_listeners.delete(listener);
    }

    /**
     * Make a change: shown at once, then kept by the background view.
     *
     * @param op - the change
     * @throws FinanceError when the change cannot be made
     */
    send(op: FinanceOp): void {
        this.shown = FinanceModel.apply(this.shown, op, new Date());
        const op_id = FinanceModel.new_id("op");
        this.list_pending.push({ op_id, op });
        this.notify();
        FinanceSync.send({ type: "op", op_id, op }).catch((err: unknown) => {
            this.list_pending = this.list_pending.filter((pending: PendingOp) => pending.op_id !== op_id);
            this.rebase();
            this.on_refused(err instanceof Error ? err.message : String(err));
        });
    }

    /** Ask the background view to read the accounts' mail now. */
    fetch_now(): void {
        this.fetch = { ...this.fetch, status: "running", message: "" };
        this.notify();
        FinanceSync.send({ type: "fetch" }).catch((err: unknown) => this.on_refused(err instanceof Error ? err.message : String(err)));
    }

    /** Read the people again, as when the view shows. */
    async read_people(): Promise<void> {
        try {
            this.list_people = await people.list();
            this.notify();
        } catch (err: unknown) {
            if (!(err instanceof PermissionError) && !(err instanceof UnknownMethodError)) {
                throw err;
            }
        }
    }

    private receive(message: PluginMessage): void {
        const sync = FinanceSync.receive(message);
        if (sync?.type === "state") {
            if (sync.document.revision < this.confirmed.revision) {
                return;
            }
            this.confirmed = sync.document;
            this.has_state = true;
            if (sync.applied_op_id !== null) {
                const index = this.list_pending.findIndex((pending: PendingOp) => pending.op_id === sync.applied_op_id);
                this.list_pending = this.list_pending.slice(index + 1);
            }
            this.rebase();
        } else if (sync?.type === "refused") {
            const is_mine = this.list_pending.some((pending: PendingOp) => pending.op_id === sync.op_id);
            this.list_pending = this.list_pending.filter((pending: PendingOp) => pending.op_id !== sync.op_id);
            if (is_mine) {
                this.rebase();
                this.on_refused(sync.message);
            }
        } else if (sync?.type === "fetch_state") {
            this.fetch = sync.state;
            this.notify();
        }
    }

    private rebase(): void {
        let shown = this.confirmed;
        const list_kept: PendingOp[] = [];
        for (const pending of this.list_pending) {
            try {
                shown = FinanceModel.apply(shown, pending.op, new Date());
                list_kept.push(pending);
            } catch (err: unknown) {
                if (!(err instanceof FinanceError)) {
                    throw err;
                }
            }
        }
        this.list_pending = list_kept;
        shown.revision = this.confirmed.revision;
        this.shown = shown;
        this.notify();
    }

    private notify(): void {
        for (const listener of [...this.set_listeners]) {
            listener();
        }
    }
}
