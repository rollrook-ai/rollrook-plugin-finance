import type { Person } from "@rollrook-ai/sdk";
import type { Participant } from "../finance-model.js";
import { FinanceModel } from "../finance-model.js";
import { Dom } from "./dom.js";

/**
 * A small panel under a button for picking who a transaction was with: a
 * search over People, and the typed name itself for someone not in People.
 */
export class PeoplePicker {
    static readonly MARGIN = 8;

    static readonly RESULT_LIMIT = 8;

    private static current: PeoplePicker | undefined = undefined;

    private readonly panel = Dom.element("div", "people-panel");
    private readonly input = Dom.element("input", "people-search");
    private readonly list = Dom.element("div", "people-results");
    private readonly list_people: readonly Person[];
    private readonly set_taken: Set<string>;
    private readonly on_pick: (participant: Participant) => void;
    private readonly on_pointer = (event: PointerEvent): void => {
        if (event.target instanceof Node && !this.panel.contains(event.target)) {
            this.close();
        }
    };
    private active_index = 0;

    private constructor(list_people: readonly Person[], list_taken: readonly Participant[], on_pick: (participant: Participant) => void) {
        this.list_people = list_people;
        this.set_taken = new Set(list_taken.map((participant: Participant) => participant.person_id ?? participant.name.toLowerCase()));
        this.on_pick = on_pick;
        this.input.type = "text";
        this.input.placeholder = "Name";
        this.input.setAttribute("aria-label", "Search people");
        this.input.addEventListener("input", () => {
            this.active_index = 0;
            this.render();
        });
        this.input.addEventListener("keydown", (event: KeyboardEvent) => this.key(event));
        this.panel.append(this.input, this.list);
    }

    /**
     * Open the picker under an element.
     *
     * @param anchor - the button it opens from
     * @param list_people - the user's people
     * @param list_taken - who is picked already
     * @param on_pick - called with the person or name picked
     */
    static open(anchor: HTMLElement, list_people: readonly Person[], list_taken: readonly Participant[], on_pick: (participant: Participant) => void): void {
        PeoplePicker.current?.close();
        const picker = new PeoplePicker(list_people, list_taken, on_pick);
        PeoplePicker.current = picker;
        picker.show(anchor);
    }

    private show(anchor: HTMLElement): void {
        document.body.append(this.panel);
        this.render();
        const rect = anchor.getBoundingClientRect();
        const width = this.panel.offsetWidth;
        const left = Math.max(PeoplePicker.MARGIN, Math.min(rect.left, window.innerWidth - width - PeoplePicker.MARGIN));
        let top = rect.bottom + 4;
        if (top + this.panel.offsetHeight > window.innerHeight - PeoplePicker.MARGIN) {
            top = Math.max(PeoplePicker.MARGIN, rect.top - 4 - this.panel.offsetHeight);
        }
        this.panel.style.left = `${left}px`;
        this.panel.style.top = `${top}px`;
        requestAnimationFrame(() => this.panel.classList.add("is-open"));
        document.addEventListener("pointerdown", this.on_pointer, true);
        this.input.focus();
    }

    private close(): void {
        if (PeoplePicker.current === this) {
            PeoplePicker.current = undefined;
        }
        document.removeEventListener("pointerdown", this.on_pointer, true);
        const panel = this.panel;
        panel.classList.remove("is-open");
        panel.style.pointerEvents = "none";
        setTimeout(() => panel.remove(), Dom.is_reduced_motion() ? 0 : 140);
    }

    private matches(): Participant[] {
        const query = this.input.value.trim().toLowerCase();
        const list_found: Participant[] = this.list_people
            .filter((person: Person) => !this.set_taken.has(person.id))
            .filter((person: Person) => query === "" || person.name.toLowerCase().includes(query) || person.list_addresses.some((address: string) => address.toLowerCase().includes(query)))
            .slice(0, PeoplePicker.RESULT_LIMIT)
            .map((person: Person) => ({ person_id: person.id, name: person.name }));
        const is_exact = list_found.some((participant: Participant) => participant.name.toLowerCase() === query);
        if (query !== "" && !is_exact && !this.set_taken.has(query)) {
            list_found.push({ person_id: null, name: this.input.value.trim() });
        }
        return list_found;
    }

    private render(): void {
        const list_matches = this.matches();
        this.active_index = Math.min(this.active_index, Math.max(list_matches.length - 1, 0));
        this.list.replaceChildren(...list_matches.map((participant: Participant, index: number) => {
            const row = Dom.element("button", index === this.active_index ? "people-row is-active" : "people-row");
            row.type = "button";
            row.append(PeoplePicker.avatar(participant), Dom.element("span", "people-name", participant.person_id === null ? `Add “${participant.name}”` : participant.name));
            row.addEventListener("click", () => this.pick(participant));
            return row;
        }));
        this.list.hidden = list_matches.length === 0;
    }

    private pick(participant: Participant): void {
        this.close();
        this.on_pick(participant);
    }

    private key(event: KeyboardEvent): void {
        const list_matches = this.matches();
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            this.close();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            this.active_index = (this.active_index + step + list_matches.length) % Math.max(list_matches.length, 1);
            this.render();
        } else if (event.key === "Enter") {
            event.preventDefault();
            const participant = list_matches[this.active_index];
            if (participant !== undefined) {
                this.pick(participant);
            }
        }
    }

    /**
     * @param participant - someone a transaction was with
     * @returns a round mark with their initials
     */
    static avatar(participant: Participant): HTMLElement {
        const words = participant.name.split(/[\s.@_-]+/).filter((word: string) => word !== "").slice(0, 2);
        const initials = words.map((word: string) => word.charAt(0).toUpperCase()).join("") || "?";
        const mark = Dom.element("span", participant.person_id === null ? "avatar is-loose" : "avatar", initials);
        mark.title = participant.name;
        let hash = 0;
        for (const character of participant.name) {
            hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
        }
        mark.style.setProperty("--avatar-color", FinanceModel.LIST_PALETTE[hash % FinanceModel.LIST_PALETTE.length] ?? "#8b7cf6");
        return mark;
    }
}
