/** A change the finance model refuses: a missing account, a bad amount or time, an unknown category. */
export class FinanceError extends Error {
    /**
     * @param message - what is wrong, in words the assistant and the user can act on
     */
    constructor(message: string) {
        super(message);
        this.name = "FinanceError";
    }
}
