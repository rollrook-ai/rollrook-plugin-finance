import { FailedError, Wire, files, plugin } from "@rollrook-ai/sdk";
import type { PluginMessage, SettingValues } from "@rollrook-ai/sdk";
import { FinanceCodec } from "./finance-codec.js";
import { FinanceError } from "./finance-error.js";
import type { FinanceDocument, FinanceOp } from "./finance-model.js";

/** How often the plugin reads the accounts' mail by itself. */
export type FetchInterval = "off" | "hourly" | "every_6_hours" | "daily";

/** Where the reading of mail stands. */
export interface FetchState {
    status: "idle" | "running" | "failed";
    /** When the last read began, ISO 8601. */
    started_at: string | null;
    /** When the last read ended, ISO 8601. */
    finished_at: string | null;
    /** Raven's last line about it, or why it failed. */
    message: string;
    /** The conversation the last read ran in. */
    conversation_id: string | null;
}

/** The plugin's settings, read with their defaults. */
export interface FinanceSettings {
    fetch_interval: FetchInterval;
}

/** What the views and the background view say to one another through `plugin.broadcast`. */
export type SyncMessage =
    | { type: "hello" }
    | { type: "op"; op_id: string; op: FinanceOp }
    | { type: "state"; document: FinanceDocument; applied_op_id: string | null }
    | { type: "refused"; op_id: string; message: string }
    | { type: "fetch" }
    | { type: "fetch_state"; state: FetchState };

/**
 * The finance file, the settings and the messages between the plugin's
 * pages: the background view keeps `finance.json` and is the only one to
 * write it; views send it changes and take every new state it broadcasts.
 */
export class FinanceSync {
    static readonly FILE_PATH = "finance.json";

    static readonly FETCH_INTERVAL_KEY = "fetch_interval";

    /** The storage key of where the reading of mail stands. */
    static readonly FETCH_STATE_KEY = "fetch_state";

    static readonly LIST_INTERVALS: readonly FetchInterval[] = ["off", "hourly", "every_6_hours", "daily"];

    static readonly IDLE_FETCH: FetchState = {
        status: "idle",
        started_at: null,
        finished_at: null,
        message: "",
        conversation_id: null,
    };

    /**
     * Read the finance file.
     *
     * @returns the document, or undefined when there is no file yet
     * @throws FinanceError when the file is not a finance document
     */
    static async read(): Promise<FinanceDocument | undefined> {
        let text: string;
        try {
            text = await files.read(FinanceSync.FILE_PATH);
        } catch (err: unknown) {
            if (err instanceof FailedError) {
                return undefined;
            }
            throw err;
        }
        let raw: unknown;
        try {
            raw = JSON.parse(text);
        } catch (err: unknown) {
            if (err instanceof SyntaxError) {
                throw new FinanceError(`the finance file is not JSON: ${err.message}`);
            }
            throw err;
        }
        return FinanceCodec.document(raw);
    }

    /**
     * @param document - the document to keep
     */
    static async write(document: FinanceDocument): Promise<void> {
        await files.write(FinanceSync.FILE_PATH, `${JSON.stringify(document, null, 1)}\n`);
    }

    /**
     * @param message - a message to the plugin's other pages
     */
    static async send(message: SyncMessage): Promise<void> {
        await plugin.broadcast(FinanceCodec.json(message));
    }

    /**
     * Read a message from another page.
     *
     * @param received - the `message` event
     * @returns the message, or undefined when it is not one of ours or malformed
     */
    static receive(received: PluginMessage): SyncMessage | undefined {
        const raw = received.message;
        if (!Wire.is_record(raw)) {
            return undefined;
        }
        try {
            switch (raw["type"]) {
                case "hello":
                    return { type: "hello" };
                case "fetch":
                    return { type: "fetch" };
                case "op":
                    return typeof raw["op_id"] === "string" ? { type: "op", op_id: raw["op_id"], op: FinanceCodec.op(raw["op"]) } : undefined;
                case "state":
                    return {
                        type: "state",
                        document: FinanceCodec.document(raw["document"]),
                        applied_op_id: typeof raw["applied_op_id"] === "string" ? raw["applied_op_id"] : null,
                    };
                case "refused":
                    return typeof raw["op_id"] === "string" && typeof raw["message"] === "string"
                        ? { type: "refused", op_id: raw["op_id"], message: raw["message"] }
                        : undefined;
                case "fetch_state":
                    return { type: "fetch_state", state: FinanceSync.fetch_state(raw["state"]) };
                default:
                    return undefined;
            }
        } catch (err: unknown) {
            if (err instanceof FinanceError) {
                return undefined;
            }
            throw err;
        }
    }

    /**
     * @param raw - a kept or broadcast fetch state
     * @returns the state, idle when it is not one
     */
    static fetch_state(raw: unknown): FetchState {
        if (!Wire.is_record(raw)) {
            return { ...FinanceSync.IDLE_FETCH };
        }
        const status = raw["status"];
        return {
            status: status === "running" || status === "failed" ? status : "idle",
            started_at: typeof raw["started_at"] === "string" ? raw["started_at"] : null,
            finished_at: typeof raw["finished_at"] === "string" ? raw["finished_at"] : null,
            message: typeof raw["message"] === "string" ? raw["message"] : "",
            conversation_id: typeof raw["conversation_id"] === "string" ? raw["conversation_id"] : null,
        };
    }

    /**
     * @param values - the settings' values
     * @returns the plugin's settings
     */
    static settings(values: SettingValues): FinanceSettings {
        const interval = FinanceSync.LIST_INTERVALS.find((candidate: FetchInterval) => candidate === values[FinanceSync.FETCH_INTERVAL_KEY]);
        return { fetch_interval: interval ?? "daily" };
    }
}
