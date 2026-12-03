import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

/**
 * Renders the README's screenshots: starts the dev server, where the mock
 * host stands in for RollRook and the background view seeds made-up demo
 * accounts, and photographs each view in a headless browser with a
 * throwaway profile, in the light and the dark theme.
 */
class ScreenshotRun {
    static OUT_DIR = "screenshots";

    static SCALE = 2;

    static SETTLE_MS = 1400;

    /** CSS transitions run on real time, whatever the page's clock says. */
    static TRANSITION_MS = 1200;

    static PAGE_SIZE = { width: 1320, height: 860 };

    static DOCK_SIZE = { width: 360, height: 760 };

    static TOOLBAR_TAG = "rollrook-mock-host";

    /** The moment the demo is set at, late in a month so its charts have a month behind them. */
    static DEMO_NOW = new Date("2026-12-27T19:40:00+08:00");

    /**
     * @param browser - the headless browser
     * @param base_url - where the dev server listens
     * @param scheme - light or dark
     * @param view - the view's html file
     * @param size - the viewport
     * @returns a page showing the view, its demo data loaded
     */
    static async open(browser, base_url, scheme, view, size) {
        const context = await browser.newContext({
            viewport: size,
            deviceScaleFactor: ScreenshotRun.SCALE,
            colorScheme: scheme,
            reducedMotion: "no-preference",
            locale: "en-GB",
            timezoneId: "Asia/Singapore",
        });
        await context.clock.install({ time: ScreenshotRun.DEMO_NOW });
        const page = await context.newPage();
        page.on("pageerror", (err) => console.error(`${view}: ${err.message}`));
        page.on("console", (message) => {
            if (message.type() === "error") {
                console.error(`${view}: ${message.text()}`);
            }
        });
        await page.goto(`${base_url}${view}`);
        await page.waitForFunction(() => document.querySelector(".tx-row, .stat-tile") !== null);
        await page.addStyleTag({ content: `${ScreenshotRun.TOOLBAR_TAG} { display: none !important; }` });
        await ScreenshotRun.settle(page);
        return page;
    }

    /**
     * Let the animations finish: the demo's clock is faked, so time is run forward by hand.
     *
     * @param page - a page
     */
    static async settle(page) {
        await page.clock.runFor(ScreenshotRun.SETTLE_MS);
        await page.waitForTimeout(ScreenshotRun.TRANSITION_MS);
    }

    /**
     * @param page - a page
     * @param name - the file's name without extension
     */
    static async save(page, name) {
        const file_path = path.join(ScreenshotRun.OUT_DIR, `${name}.png`);
        await page.screenshot({ path: file_path });
        console.log(file_path);
    }

    /**
     * @param browser - the headless browser
     * @param base_url - where the dev server listens
     * @param scheme - light or dark
     */
    static async shoot(browser, base_url, scheme) {
        const overview = await ScreenshotRun.open(browser, base_url, scheme, "page.html", ScreenshotRun.PAGE_SIZE);
        const chart = await overview.$(".main-chart svg");
        const box = chart === null ? null : await chart.boundingBox();
        if (box !== null) {
            await overview.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.5);
            await ScreenshotRun.settle(overview);
        }
        await ScreenshotRun.save(overview, `overview-${scheme}`);
        await overview.mouse.move(2, 2);
        await overview.locator(".account-item", { hasText: "Rewards Visa" }).click();
        await ScreenshotRun.settle(overview);
        await ScreenshotRun.save(overview, `card-${scheme}`);
        await overview.locator(".account-item", { hasText: "All accounts" }).click();
        await overview.locator("button.segment", { hasText: "Transactions" }).click();
        await ScreenshotRun.settle(overview);
        await overview.locator(".tx-row.is-untagged").first().click();
        await ScreenshotRun.settle(overview);
        await ScreenshotRun.save(overview, `transactions-${scheme}`);
        await overview.context().close();
        const dock = await ScreenshotRun.open(browser, base_url, scheme, "dock.html", ScreenshotRun.DOCK_SIZE);
        await ScreenshotRun.save(dock, `dock-${scheme}`);
        await dock.context().close();
    }
}

async function main() {
    fs.mkdirSync(ScreenshotRun.OUT_DIR, { recursive: true });
    const server = await createServer({ server: { port: 0, strictPort: false }, logLevel: "error" });
    await server.listen();
    const base_url = server.resolvedUrls?.local[0] ?? "http://localhost:5173/";
    const browser = await chromium.launch({ headless: true });
    try {
        for (const scheme of ["light", "dark"]) {
            await ScreenshotRun.shoot(browser, base_url, scheme);
        }
    } finally {
        await browser.close();
        await server.close();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
