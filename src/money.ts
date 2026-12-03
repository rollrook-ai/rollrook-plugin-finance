import { FinanceError } from "./finance-error.js";

/** Amounts in a currency: rounding to its minor unit, formatting, and masking account numbers. */
export class Money {
    /** A currency code: three capital letters (ISO 4217). */
    static readonly CURRENCY_PATTERN = /^[A-Z]{3}$/;

    /** How many digits of an account number show when it is masked. */
    static readonly MASK_VISIBLE_DIGITS = 4;

    /** The dots standing for the hidden digits. */
    static readonly MASK_DOTS = "••••";

    /** The currency a new account starts in when none is known. */
    static readonly DEFAULT_CURRENCY = "USD";

    private static readonly map_decimals = new Map<string, number>();

    /**
     * @param currency - a currency code
     * @returns the digits after the point in its minor unit (2 for SGD, 0 for JPY)
     */
    static decimals(currency: string): number {
        const known = Money.map_decimals.get(currency);
        if (known !== undefined) {
            return known;
        }
        let digits = 2;
        try {
            digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
        } catch (err: unknown) {
            if (!(err instanceof RangeError)) {
                throw err;
            }
        }
        Money.map_decimals.set(currency, digits);
        return digits;
    }

    /**
     * @param amount - an amount
     * @param currency - its currency
     * @returns the amount rounded to the currency's minor unit
     */
    static round(amount: number, currency: string): number {
        const scale = 10 ** Money.decimals(currency);
        const rounded = Math.round((amount + Number.EPSILON * Math.sign(amount)) * scale) / scale;
        return Object.is(rounded, -0) ? 0 : rounded;
    }

    /**
     * Read a currency code.
     *
     * @param text - what was given
     * @returns the code in capitals
     * @throws FinanceError when it is not three letters
     */
    static currency(text: string): string {
        const code = text.trim().toUpperCase();
        if (!Money.CURRENCY_PATTERN.test(code)) {
            throw new FinanceError(`${text} is not a currency code such as SGD or USD`);
        }
        return code;
    }

    /**
     * Read an amount.
     *
     * @param value - a number, or text such as "1,204.50"
     * @param currency - its currency
     * @returns the amount, rounded to the currency's minor unit
     * @throws FinanceError when it is not a finite number
     */
    static parse(value: unknown, currency: string): number {
        const number = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/[,\s]/g, "")) : Number.NaN;
        if (!Number.isFinite(number)) {
            throw new FinanceError(`${String(value)} is not an amount`);
        }
        return Money.round(number, currency);
    }

    /**
     * @param amount - an amount
     * @param currency - its currency
     * @param options - whether to show a plus sign, and whether to drop the minor unit
     * @returns the amount with its currency, as the Mac's locale writes it
     */
    static format(amount: number, currency: string, options: { is_signed?: boolean; is_whole?: boolean } = {}): string {
        const digits = options.is_whole === true ? 0 : Money.decimals(currency);
        return new Intl.NumberFormat(undefined, {
            style: "currency",
            currency,
            minimumFractionDigits: digits,
            maximumFractionDigits: digits,
            signDisplay: options.is_signed === true ? "exceptZero" : "auto",
        }).format(amount);
    }

    /**
     * A short amount for a chart's axis: 1.2k, 30k, 1.5M.
     *
     * @param amount - an amount
     * @param currency - its currency
     * @returns the amount, compact
     */
    static compact(amount: number, currency: string): string {
        return new Intl.NumberFormat(undefined, {
            style: "currency",
            currency,
            notation: "compact",
            maximumFractionDigits: 1,
        }).format(amount);
    }

    /**
     * @param number - an account, card or wallet number
     * @returns its last four digits behind dots, or "" when it has none
     */
    static mask(number: string): string {
        const digits = number.replace(/[^0-9A-Za-z]/g, "");
        if (digits === "") {
            return "";
        }
        return `${Money.MASK_DOTS} ${digits.slice(-Money.MASK_VISIBLE_DIGITS)}`;
    }

    /**
     * @param number - an account, card or wallet number
     * @returns its last four digits or letters, or "" when it has none
     */
    static last_digits(number: string): string {
        return number.replace(/[^0-9A-Za-z]/g, "").slice(-Money.MASK_VISIBLE_DIGITS);
    }
}
