import { FinanceError } from "./finance-error.js";

/** The length of a period the statistics show. */
export type PeriodUnit = "day" | "week" | "month";

/** A span of time the statistics cover: from `start` up to, not including, `end`. */
export interface Period {
    unit: PeriodUnit;
    start: Date;
    end: Date;
}

/** A moment read from what the user or the assistant gave: a date alone, or a date and time. */
export interface ReadMoment {
    /** The moment; noon for a date alone, so it stays on its day in any time zone near the Mac's. */
    date: Date;
    has_time: boolean;
}

/** Times as the plugin keeps and reads them: ISO 8601 in the Mac's time zone, and the periods of the statistics. */
export class FinanceTime {
    static readonly DAY_MS = 86_400_000;

    static readonly HOUR_MS = 3_600_000;

    static readonly MINUTE_MS = 60_000;

    /** The hour a date given without a time is kept at. */
    static readonly DATE_ONLY_HOUR = 12;

    /** Weeks start on Monday. */
    static readonly WEEK_START_DAY = 1;

    static readonly LIST_UNITS: readonly PeriodUnit[] = ["day", "week", "month"];

    private static readonly DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

    private static readonly DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

    /**
     * Read a moment.
     *
     * @param text - ISO 8601: a date (2026-12-05), or a date and time, with or without an offset; without one it is the Mac's time zone
     * @returns the moment and whether a time was given
     * @throws FinanceError when it is not ISO 8601
     */
    static read(text: string): ReadMoment {
        const trimmed = text.trim();
        const date_match = FinanceTime.DATE_PATTERN.exec(trimmed);
        if (date_match !== null) {
            const date = new Date(Number(date_match[1]), Number(date_match[2]) - 1, Number(date_match[3]), FinanceTime.DATE_ONLY_HOUR);
            if (Number.isNaN(date.getTime()) || FinanceTime.date_key(date) !== trimmed) {
                throw new FinanceError(`${text} is not a date`);
            }
            return { date, has_time: false };
        }
        if (!FinanceTime.DATE_TIME_PATTERN.test(trimmed)) {
            throw new FinanceError(`${text} is not ISO 8601, such as 2026-12-05 or 2026-12-05T14:30`);
        }
        const date = new Date(trimmed.replace(" ", "T"));
        if (Number.isNaN(date.getTime())) {
            throw new FinanceError(`${text} is not a moment`);
        }
        return { date, has_time: true };
    }

    /**
     * @param date - a moment
     * @returns it as ISO 8601 in the Mac's time zone, with its offset: 2026-12-03T15:00:00+08:00
     */
    static iso(date: Date): string {
        const offset_minutes = -date.getTimezoneOffset();
        const sign = offset_minutes >= 0 ? "+" : "-";
        const absolute = Math.abs(offset_minutes);
        const offset = `${sign}${FinanceTime.pad(Math.floor(absolute / 60))}:${FinanceTime.pad(absolute % 60)}`;
        return `${FinanceTime.date_key(date)}T${FinanceTime.pad(date.getHours())}:${FinanceTime.pad(date.getMinutes())}:${FinanceTime.pad(date.getSeconds())}${offset}`;
    }

    /**
     * @param date - a moment
     * @returns its day in the Mac's time zone: 2026-12-03
     */
    static date_key(date: Date): string {
        return `${date.getFullYear()}-${FinanceTime.pad(date.getMonth() + 1)}-${FinanceTime.pad(date.getDate())}`;
    }

    /**
     * @param date_key - a day, YYYY-MM-DD
     * @returns its first moment in the Mac's time zone
     */
    static day_start(date_key: string): Date {
        const read = FinanceTime.read(date_key).date;
        return new Date(read.getFullYear(), read.getMonth(), read.getDate());
    }

    /**
     * @param text - a moment the plugin kept
     * @returns it as a Date
     */
    static parse(text: string): Date {
        return new Date(text);
    }

    /**
     * @param unit - day, week or month
     * @param anchor - a moment inside the period
     * @returns the period holding it
     */
    static period(unit: PeriodUnit, anchor: Date): Period {
        const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
        if (unit === "day") {
            return { unit, start, end: FinanceTime.add_days(start, 1) };
        }
        if (unit === "week") {
            const back = (start.getDay() - FinanceTime.WEEK_START_DAY + 7) % 7;
            const week_start = FinanceTime.add_days(start, -back);
            return { unit, start: week_start, end: FinanceTime.add_days(week_start, 7) };
        }
        const month_start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
        return { unit, start: month_start, end: new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1) };
    }

    /**
     * @param period - a period
     * @param count - how many periods to move; negative for earlier
     * @returns the period that many before or after it
     */
    static shift(period: Period, count: number): Period {
        if (period.unit === "day") {
            return FinanceTime.period("day", FinanceTime.add_days(period.start, count));
        }
        if (period.unit === "week") {
            return FinanceTime.period("week", FinanceTime.add_days(period.start, 7 * count));
        }
        return FinanceTime.period("month", new Date(period.start.getFullYear(), period.start.getMonth() + count, 1));
    }

    /**
     * The steps a period's chart is drawn in: hours of a day, days of a week or a month.
     *
     * @param period - a period
     * @returns the start of each step, in order
     */
    static buckets(period: Period): Date[] {
        const list_starts: Date[] = [];
        if (period.unit === "day") {
            for (let hour = 0; hour < 24; hour += 1) {
                list_starts.push(new Date(period.start.getFullYear(), period.start.getMonth(), period.start.getDate(), hour));
            }
            return list_starts;
        }
        for (let day = period.start; day < period.end; day = FinanceTime.add_days(day, 1)) {
            list_starts.push(day);
        }
        return list_starts;
    }

    /**
     * @param period - a period
     * @param date - a moment
     * @returns whether the moment falls in it
     */
    static contains(period: Period, date: Date): boolean {
        return date >= period.start && date < period.end;
    }

    /**
     * @param date - a day
     * @param count - days to add
     * @returns the same time of day that many days later, across daylight saving changes
     */
    static add_days(date: Date, count: number): Date {
        return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count, date.getHours(), date.getMinutes());
    }

    /**
     * @param period - a period
     * @returns its name as the header shows it: "Today", "This week", "December 2026", "Mon, 1 Dec"
     */
    static title(period: Period, now: Date): string {
        const current = FinanceTime.period(period.unit, now);
        const is_current = current.start.getTime() === period.start.getTime();
        if (period.unit === "day") {
            if (is_current) {
                return "Today";
            }
            if (FinanceTime.shift(current, -1).start.getTime() === period.start.getTime()) {
                return "Yesterday";
            }
            return period.start.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
        }
        if (period.unit === "week") {
            if (is_current) {
                return "This week";
            }
            const last = FinanceTime.add_days(period.end, -1);
            const from = period.start.toLocaleDateString(undefined, { day: "numeric", month: "short" });
            const to = last.toLocaleDateString(undefined, { day: "numeric", month: "short" });
            return `${from} – ${to}`;
        }
        return period.start.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    }

    /**
     * @param date - a moment
     * @param has_time - whether its time of day is known
     * @returns it as a transaction row shows it: "3 Dec, 14:30" or "3 Dec"
     */
    static short(date: Date, has_time: boolean): string {
        const day = date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
        return has_time ? `${day}, ${date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : day;
    }

    private static pad(value: number): string {
        return String(value).padStart(2, "0");
    }
}
