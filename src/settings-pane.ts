import "@rollrook-ai/sdk/theme.css";
import "./styles/finance.css";
import "./styles/settings.css";
import { theme, ui } from "@rollrook-ai/sdk";
import manifest from "../rollrook-plugin.json";
import { FinanceClient } from "./finance-client.js";
import type { Category } from "./finance-model.js";
import { FinanceModel } from "./finance-model.js";
import { Dom } from "./ui/dom.js";
import { Icons } from "./ui/icons.js";
import { Menu } from "./ui/menu.js";

if (import.meta.env.DEV) {
    const { MockHost } = await import("@rollrook-ai/sdk/mock");
    MockHost.install({ manifest });
}

/**
 * The plugin's pane in Settings, below the switch and the schedule RollRook
 * draws: the tags transactions are sorted under, each renamed in place,
 * recolored from the palette, or deleted, and new ones added.
 */
class FinanceSettingsPane {
    static readonly HEADER_HEIGHT = 40;

    static readonly ROW_HEIGHT = 32;

    static readonly MAX_HEIGHT = 420;

    private readonly client = new FinanceClient((message: string) => {
        ui.toast(message).catch((err: unknown) => console.error(err));
    });
    private readonly host = Dom.by_id("tags");
    private shown_key = "";
    private armed_id: string | null = null;
    private focus_id: string | null = null;

    async start(): Promise<void> {
        theme.follow();
        const add = Dom.icon_button(Icons.PLUS, "Add a tag", "icon-button");
        add.addEventListener("click", () => this.add());
        Dom.by_id("add-tag").replaceWith(add);
        this.client.listen(() => this.render());
        await this.client.start();
        this.render();
    }

    private send(op: Parameters<FinanceClient["send"]>[0]): void {
        try {
            this.client.send(op);
        } catch (err: unknown) {
            ui.toast(err instanceof Error ? err.message : String(err)).catch((toast_err: unknown) => console.error(toast_err));
        }
    }

    private add(): void {
        const document = this.client.document;
        const id = FinanceModel.new_id("category");
        let name = "New tag";
        for (let index = 2; FinanceModel.find_category(document, name) !== undefined; index += 1) {
            name = `New tag ${index}`;
        }
        this.focus_id = id;
        this.send({ kind: "add_category", category: { id, name, color: FinanceModel.next_color(document) } });
    }

    private render(): void {
        const document = this.client.document;
        const key = `${document.revision}|${document.list_categories.map((category: Category) => `${category.id}:${category.name}:${category.color}`).join(",")}|${this.armed_id ?? ""}`;
        if (key === this.shown_key) {
            return;
        }
        this.shown_key = key;
        const map_counts = new Map<string, number>();
        for (const transaction of document.list_transactions) {
            if (transaction.category_id !== null) {
                map_counts.set(transaction.category_id, (map_counts.get(transaction.category_id) ?? 0) + 1);
            }
        }
        this.host.replaceChildren(...document.list_categories.map((category: Category) => this.row(category, map_counts.get(category.id) ?? 0)));
        if (this.focus_id !== null) {
            const input = this.host.querySelector<HTMLInputElement>(`[data-id="${this.focus_id}"] input`);
            if (input !== null) {
                input.focus();
                input.select();
                this.focus_id = null;
            }
        }
        const rows = Math.ceil(document.list_categories.length / 2);
        const height = Math.min(FinanceSettingsPane.MAX_HEIGHT, FinanceSettingsPane.HEADER_HEIGHT + rows * FinanceSettingsPane.ROW_HEIGHT + 12);
        ui.height(height).catch((err: unknown) => console.error(err));
    }

    private row(category: Category, count: number): HTMLElement {
        const row = Dom.element("div", "tag-row");
        row.dataset["id"] = category.id;
        const swatch = Dom.element("button", "tag-swatch");
        swatch.type = "button";
        swatch.style.setProperty("--tag-color", category.color);
        swatch.setAttribute("aria-label", `Color of ${category.name}`);
        swatch.addEventListener("click", () => {
            Menu.open({ element: swatch }, FinanceModel.LIST_PALETTE.map((color: string, index: number) => ({
                kind: "item" as const,
                label: FinanceSettingsPane.color_name(index),
                icon: `<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="${color}"/></svg>`,
                is_checked: color === category.color,
                action: () => this.send({ kind: "update_category", id: category.id, color }),
            })));
        });
        const name = Dom.element("input", "tag-name");
        name.type = "text";
        name.value = category.name;
        name.spellcheck = false;
        name.setAttribute("aria-label", "Tag name");
        name.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Enter") {
                name.blur();
            } else if (event.key === "Escape") {
                name.value = category.name;
                name.blur();
            }
        });
        name.addEventListener("change", () => {
            const value = name.value.trim();
            if (value === "" || value === category.name) {
                name.value = category.name;
                return;
            }
            this.send({ kind: "update_category", id: category.id, name: value });
        });
        const used = Dom.element("span", "tag-count", count === 0 ? "" : String(count));
        used.title = `${count} ${count === 1 ? "transaction" : "transactions"}`;
        const is_armed = this.armed_id === category.id;
        const remove = is_armed
            ? Dom.element("button", "tag-confirm", "Delete")
            : Dom.icon_button(Icons.TRASH, `Delete ${category.name}`, "icon-button small tag-remove");
        remove.type = "button";
        if (is_armed) {
            remove.title = count === 0 ? "" : `${count} ${count === 1 ? "transaction loses" : "transactions lose"} this tag`;
        }
        remove.addEventListener("click", () => {
            if (is_armed) {
                this.armed_id = null;
                this.send({ kind: "delete_category", id: category.id });
                return;
            }
            this.armed_id = category.id;
            this.render();
            setTimeout(() => {
                if (this.armed_id === category.id) {
                    this.armed_id = null;
                    this.render();
                }
            }, 3000);
        });
        row.append(swatch, name, used, remove);
        return row;
    }

    private static color_name(index: number): string {
        return FinanceSettingsPane.LIST_COLOR_NAMES[index] ?? `Color ${index + 1}`;
    }

    private static readonly LIST_COLOR_NAMES = ["Rose", "Sky", "Violet", "Teal", "Magenta", "Cyan", "Lime", "Indigo", "Pink", "Mint", "Lavender", "Blue"];
}

new FinanceSettingsPane().start().catch((err: unknown) => console.error(err));
