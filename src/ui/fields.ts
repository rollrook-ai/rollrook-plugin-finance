import { Dom } from "./dom.js";
import { Icons } from "./icons.js";
import { Menu } from "./menu.js";

/** One choice of a picker. */
export interface PickerOption {
    value: string;
    label: string;
    icon?: string;
    color?: string;
}

/** A button showing a choice that opens a menu of the others. */
export class Picker {
    /** The button. */
    readonly element: HTMLButtonElement;

    private list_options: PickerOption[];
    private current: string;
    private readonly label = Dom.element("span", "picker-label");
    private readonly mark = Dom.element("span", "picker-mark");

    /**
     * @param options - the choices, the one chosen, its name for assistive technology, and what a choice does
     */
    constructor(options: { list_options: PickerOption[]; value: string; label: string; on_change: (value: string) => void }) {
        this.list_options = options.list_options;
        this.current = options.value;
        this.element = Dom.element("button", "picker-button");
        this.element.type = "button";
        this.element.setAttribute("aria-label", options.label);
        this.element.setAttribute("aria-haspopup", "menu");
        this.element.append(this.mark, this.label, Dom.icon(Icons.CHEVRON_DOWN, "picker-chevron"));
        this.element.addEventListener("click", () => {
            Menu.open({ element: this.element }, this.list_options.map((option: PickerOption) => ({
                kind: "item" as const,
                label: option.label,
                ...(option.icon === undefined ? {} : { icon: option.icon }),
                is_checked: option.value === this.current,
                action: () => {
                    this.show(option.value);
                    options.on_change(option.value);
                },
            })));
        });
        this.show(options.value);
    }

    /** The chosen value. */
    get value(): string {
        return this.current;
    }

    /**
     * @param value - the choice to show
     * @param list_options - new choices, when they changed
     */
    show(value: string, list_options?: PickerOption[]): void {
        if (list_options !== undefined) {
            this.list_options = list_options;
        }
        this.current = value;
        const option = this.list_options.find((candidate: PickerOption) => candidate.value === value);
        this.label.textContent = option?.label ?? "";
        this.mark.replaceChildren();
        if (option?.color !== undefined) {
            const dot = Dom.element("span", "color-dot");
            dot.style.background = option.color;
            this.mark.append(dot);
        } else if (option?.icon !== undefined) {
            this.mark.append(Dom.icon(option.icon, "picker-icon"));
        }
        this.mark.hidden = this.mark.childElementCount === 0;
    }
}

/** Addresses typed into a field, each shown as a chip with a remove button. */
export class TokenField {
    /** The field. */
    readonly element: HTMLElement;

    private list_tokens: string[];
    private readonly input = Dom.element("input", "token-input");

    /**
     * @param list_tokens - the starting tokens
     * @param placeholder - the field's placeholder
     */
    constructor(list_tokens: string[], placeholder: string) {
        this.list_tokens = [...list_tokens];
        this.element = Dom.element("div", "token-field");
        this.input.type = "text";
        this.input.placeholder = placeholder;
        this.input.setAttribute("aria-label", placeholder);
        this.input.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Enter" || event.key === "," || event.key === " ") {
                if (this.input.value.trim() !== "") {
                    event.preventDefault();
                    this.commit();
                }
            } else if (event.key === "Backspace" && this.input.value === "" && this.list_tokens.length > 0) {
                this.list_tokens.pop();
                this.render();
            }
        });
        this.input.addEventListener("blur", () => this.commit());
        this.element.addEventListener("click", () => this.input.focus());
        this.render();
    }

    /** The tokens, including what is typed and not yet a chip. */
    get tokens(): string[] {
        this.commit();
        return [...this.list_tokens];
    }

    private commit(): void {
        const list_new = this.input.value.split(/[\s,;]+/).map((token: string) => token.trim().toLowerCase()).filter((token: string) => token !== "");
        if (list_new.length === 0) {
            return;
        }
        this.list_tokens = [...new Set([...this.list_tokens, ...list_new])];
        this.input.value = "";
        this.render();
    }

    private render(): void {
        const list_chips = this.list_tokens.map((token: string) => {
            const chip = Dom.element("span", "token");
            chip.append(Dom.element("span", "token-text", token));
            const remove = Dom.icon_button(Icons.CLOSE, `Remove ${token}`, "token-remove");
            remove.addEventListener("click", (event: MouseEvent) => {
                event.stopPropagation();
                this.list_tokens = this.list_tokens.filter((candidate: string) => candidate !== token);
                this.render();
            });
            chip.append(remove);
            return chip;
        });
        this.element.replaceChildren(...list_chips, this.input);
    }
}

/** Small builders for the forms' fields. */
export class Fields {
    /**
     * @param label - the field's name
     * @param control - the field
     * @param class_name - extra classes for the row
     * @returns a labelled row of a form
     */
    static row(label: string, control: HTMLElement, class_name = ""): HTMLElement {
        const row = Dom.element("label", `form-row ${class_name}`.trim());
        row.append(Dom.element("span", "form-label", label), control);
        return row;
    }

    /**
     * @param value - its text
     * @param placeholder - its placeholder
     * @param type - text, number, date or datetime-local
     * @returns a text field
     */
    static input(value: string, placeholder = "", type = "text"): HTMLInputElement {
        const input = Dom.element("input", "form-input");
        input.type = type;
        input.value = value;
        input.placeholder = placeholder;
        input.spellcheck = false;
        input.autocomplete = "off";
        return input;
    }

    /**
     * @param value - a number, or null for an empty field
     * @param step - its step
     * @returns a number field
     */
    static number(value: number | null, step = "0.01"): HTMLInputElement {
        const input = Fields.input(value === null ? "" : String(value), "", "number");
        input.step = step;
        input.inputMode = "decimal";
        return input;
    }

    /**
     * @param input - a number field
     * @returns its number, or null when empty or not a number
     */
    static read_number(input: HTMLInputElement): number | null {
        if (input.value.trim() === "") {
            return null;
        }
        const number = Number(input.value);
        return Number.isFinite(number) ? number : null;
    }

    /**
     * Mark a field wrong for a moment.
     *
     * @param input - the field
     */
    static shake(input: HTMLElement): void {
        input.classList.remove("is-wrong");
        void input.offsetWidth;
        input.classList.add("is-wrong");
        input.focus();
    }
}
