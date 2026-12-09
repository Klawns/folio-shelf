import { expect, it } from "vitest";
import type { Book } from "./model";
import { MISSING_RETENTION_MS, pausedDuration, reconcileMissingBooks } from "./missing";

const available = (id: string): Book => ({ id, title: id, category: "Test", sizeBytes: 1, format: "pdf",
	readUrl: "file:///books/" + id + ".pdf", availability: "available", etag: "etag", lastModified: "2026-01-01T00:00:00.000Z" });

it("starts a recovery window on a successful scan and restores the same identity", () => {
	const now = Date.parse("2026-01-01T00:00:00.000Z");
	const missing = reconcileMissingBooks([], [available("book")], now, 0);
	expect(missing[0]).toMatchObject({ id: "book", availability: "missing", missingSince: new Date(now).toISOString() });
	expect(reconcileMissingBooks([available("book")], missing, now + 1_000, 0)).toEqual([available("book")]);
});

it("pauses the retention clock for failed or unobserved scans and expires after seven active days", () => {
	const now = Date.parse("2026-01-01T00:00:00.000Z");
	const prior = [{ ...available("book"), availability: "missing" as const, missingSince: new Date(now).toISOString() }];
	expect(pausedDuration(now, now + 60_000, now + 3_600_000, 30_000)).toBe(3_540_000);
	const resumed = reconcileMissingBooks([], prior, now + 3_600_000, 3_540_000);
	expect(Date.parse(resumed[0].missingSince!)).toBe(now + 3_540_000);
	expect(reconcileMissingBooks([], resumed, now + 3_540_000 + MISSING_RETENTION_MS, 0)).toEqual([]);
});
