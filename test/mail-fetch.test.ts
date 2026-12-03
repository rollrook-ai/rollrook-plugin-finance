import { describe, expect, it } from "vitest";
import manifest from "../rollrook-plugin.json";
import { FinanceModel } from "../src/finance-model.js";
import { FinanceSync } from "../src/finance-sync.js";
import { MailFetch } from "../src/mail-fetch.js";
import { NOW, sample } from "./fixtures.js";

describe("MailFetch", () => {
    it("plans the accounts that name senders, with their cards and where to read from", () => {
        const list_plan = MailFetch.plan(sample(), NOW);
        expect(list_plan.map((item) => item.account_id)).toEqual(["everyday", "kite"]);
        expect(list_plan[0]?.list_cards).toEqual([{ account_id: "visa", name: "Rewards Visa", last_digits: "9010" }]);
        expect(list_plan[0]?.last_digits).toBe("2137");
        expect(list_plan[0]?.since).toBe("2026-11-03T10:00:00+08:00");
    });

    it("reads again from a little before the newest message read", () => {
        const document = FinanceModel.apply(sample(), { kind: "mark_fetched", account_id: "kite", through: "2026-12-02T20:00:00+08:00", run_at: "x" }, NOW);
        expect(MailFetch.plan(document, NOW)[1]?.since).toBe("2026-12-02T14:00:00+08:00");
    });

    it("never hands Raven a full number", () => {
        expect(JSON.stringify(MailFetch.plan(sample(), NOW))).not.toContain("4000 1234");
    });

    it("names the tools by the names the assistant sees", () => {
        const prompt = MailFetch.prompt();
        const set_tools = new Set(manifest.contributes.raven.tools.map((tool) => tool.name));
        for (const name of prompt.match(/finance_[a-z_]+/g) ?? []) {
            expect(set_tools.has(name.slice(MailFetch.TOOL_PREFIX.length))).toBe(true);
        }
        expect(manifest.id.split(".").pop()).toBe(MailFetch.TOOL_PREFIX.slice(0, -1));
    });

    it("is due once the interval has passed since the last start, and never while running or off", () => {
        const idle = { ...FinanceSync.IDLE_FETCH, started_at: "2026-12-03T08:30:00+08:00" };
        expect(MailFetch.is_due(idle, "hourly", NOW)).toBe(true);
        expect(MailFetch.is_due(idle, "daily", NOW)).toBe(false);
        expect(MailFetch.is_due({ ...idle, status: "running" }, "hourly", NOW)).toBe(false);
        expect(MailFetch.is_due(FinanceSync.IDLE_FETCH, "off", NOW)).toBe(false);
        expect(MailFetch.is_due(FinanceSync.IDLE_FETCH, "daily", NOW)).toBe(true);
        expect(MailFetch.is_stale({ ...idle, status: "running", started_at: "2026-12-03T09:00:00+08:00" }, NOW)).toBe(true);
    });

    it("keeps Raven's last line as the summary", () => {
        expect(MailFetch.summary("Read 4 messages.\n\nAdded 3 to Everyday, nothing new for Kite Pay.\n")).toBe("Added 3 to Everyday, nothing new for Kite Pay.");
    });
});
