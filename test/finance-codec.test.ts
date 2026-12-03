import { describe, expect, it } from "vitest";
import { FinanceCodec } from "../src/finance-codec.js";
import { FinanceError } from "../src/finance-error.js";
import type { FinanceOp } from "../src/finance-model.js";
import { Money } from "../src/money.js";
import { sample } from "./fixtures.js";

describe("FinanceCodec", () => {
    it("reads back what it writes", () => {
        const document = sample();
        expect(FinanceCodec.document(FinanceCodec.json(document))).toEqual(document);
        const op: FinanceOp = { kind: "update_transaction", id: "lunch", changes: { category_id: null, list_participants: [{ person_id: "p1", name: "Alex Chen" }] } };
        expect(FinanceCodec.op(FinanceCodec.json(op))).toEqual(op);
    });

    it("refuses what is not a change or a document", () => {
        expect(() => FinanceCodec.op({ kind: "launch" })).toThrow(FinanceError);
        expect(() => FinanceCodec.document({ revision: "one" })).toThrow(FinanceError);
        expect(() => FinanceCodec.account({ id: "a", kind: "safe", name: "A", currency: "SGD", opening_balance: 0, opening_date: "2026-12-01" })).toThrow(FinanceError);
    });
});

describe("Money", () => {
    it("masks numbers to their last four", () => {
        expect(Money.mask("4000 1234 5678 9010")).toBe("•••• 9010");
        expect(Money.mask("")).toBe("");
        expect(Money.last_digits("KP-71-4471")).toBe("4471");
    });

    it("rounds to the currency's minor unit and reads amounts with separators", () => {
        expect(Money.round(0.1 + 0.2, "SGD")).toBe(0.3);
        expect(Money.round(1.005, "SGD")).toBe(1.01);
        expect(Money.parse("1,204.50", "SGD")).toBe(1204.5);
        expect(() => Money.parse("lots", "SGD")).toThrow(FinanceError);
        expect(Money.currency(" usd ")).toBe("USD");
    });
});
