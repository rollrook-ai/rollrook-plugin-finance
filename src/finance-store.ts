import { PermissionError, UnknownMethodError, events, people, settings } from "@rollrook-ai/sdk";
import type { Person, PluginMessage, SettingValues } from "@rollrook-ai/sdk";
import { FinanceError } from "./finance-error.js";
import type { FinanceDocument, FinanceOp } from "./finance-model.js";
import { FinanceModel } from "./finance-model.js";
import type { FinanceSettings } from "./finance-sync.js";
import { FinanceSync } from "./finance-sync.js";
import type { FinanceRepository } from "./finance-tools.js";

/**
 * The background view's store: it owns `finance.json`, applies the changes
 * the views and the assistant's tools make one at a time, keeps each and
 * tells the views.
 */
export class FinanceStore implements FinanceRepository {
    /** How long the people read from RollRook are reused. */
    static readonly PEOPLE_CACHE_MS = 60_000;

    private current: FinanceDocument = FinanceModel.empty();
    private finance_settings: FinanceSettings = FinanceSync.settings({});
    private queue: Promise<unknown> = Promise.resolve();
    private list_people: Person[] = [];
    private people_read_at = 0;
    private readonly initial: () => FinanceDocument;
    private readonly set_setting_listeners = new Set<(settings: FinanceSettings) => void>();

    /**
     * @param initial - the document a new user starts with
     */
    constructor(initial: () => FinanceDocument = () => FinanceModel.initial()) {
        this.initial = initial;
    }

    /** Read the file, or start one, and begin answering the views. */
    async start(): Promise<void> {
        this.finance_settings = FinanceSync.settings(await settings.get());
        const stored = await FinanceSync.read();
        this.current = stored ?? this.initial();
        if (stored === undefined) {
            await FinanceSync.write(this.current);
        }
        events.on("message", (message: PluginMessage) => this.receive(message));
        events.on("settings.changed", (values: SettingValues) => {
            this.finance_settings = FinanceSync.settings(values);
            for (const listener of this.set_setting_listeners) {
                listener(this.finance_settings);
            }
        });
        await FinanceSync.send({ type: "state", document: this.current, applied_op_id: null });
    }

    /** The plugin's settings. */
    get settings(): FinanceSettings {
        return this.finance_settings;
    }

    /**
     * @param listener - called when the settings change
     */
    on_settings(listener: (settings: FinanceSettings) => void): void {
        this.set_setting_listeners.add(listener);
    }

    /** @inheritdoc */
    document(): FinanceDocument {
        return this.current;
    }

    /** @inheritdoc */
    now(): Date {
        return new Date();
    }

    /** @inheritdoc */
    apply(op: FinanceOp): Promise<FinanceDocument> {
        return this.enqueue(op, null);
    }

    /** @inheritdoc */
    async people(): Promise<Person[]> {
        if (Date.now() - this.people_read_at < FinanceStore.PEOPLE_CACHE_MS) {
            return this.list_people;
        }
        try {
            this.list_people = await people.list();
        } catch (err: unknown) {
            if (!(err instanceof PermissionError) && !(err instanceof UnknownMethodError)) {
                throw err;
            }
            this.list_people = [];
        }
        this.people_read_at = Date.now();
        return this.list_people;
    }

    private enqueue(op: FinanceOp, op_id: string | null): Promise<FinanceDocument> {
        const result = this.queue.then(() => this.commit(op, op_id));
        this.queue = result.catch(() => undefined);
        return result;
    }

    private async commit(op: FinanceOp, op_id: string | null): Promise<FinanceDocument> {
        const next = FinanceModel.apply(this.current, op, this.now());
        await FinanceSync.write(next);
        this.current = next;
        await FinanceSync.send({ type: "state", document: next, applied_op_id: op_id });
        return next;
    }

    private receive(message: PluginMessage): void {
        const sync = FinanceSync.receive(message);
        if (sync?.type === "hello") {
            FinanceSync.send({ type: "state", document: this.current, applied_op_id: null }).catch((err: unknown) => console.error(err));
        } else if (sync?.type === "op") {
            this.enqueue(sync.op, sync.op_id).catch((err: unknown) => {
                const text = err instanceof Error ? err.message : String(err);
                FinanceSync.send({ type: "refused", op_id: sync.op_id, message: text }).catch((send_err: unknown) => console.error(send_err));
                if (!(err instanceof FinanceError)) {
                    console.error(err);
                }
            });
        }
    }
}
