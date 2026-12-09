import { describe, expect, it } from "vitest";
import { Progress } from "./model";
import { PageSample, capturePage } from "./progress-capture";

const viewer = {};
const document = {};
const progress = (page: number, completed = false): Progress => ({
	id: "progress", bookId: "book", deviceId: "device", page, completed,
	updatedAt: "2026-01-01T00:00:00Z", parents: [],
});
const sample: PageSample = { viewer, document, bookId: "book", page: 3, since: 0, handled: false, moved: true };

describe("automatic page capture policy", () => {
	it("requires a stable repeated observation", () => {
		const first = capturePage(undefined, { viewer, document, bookId: "book", page: 3 }, [], 100);
		expect(first.save).toBe(false);
		expect(capturePage(first.sample, { viewer, document, bookId: "book", page: 3 }, [], 2099).save).toBe(false);
		expect(capturePage(first.sample, { viewer, document, bookId: "book", page: 3 }, [], 2100).save).toBe(true);
	});

	it.each([
		["conflict", [progress(2), progress(4)]],
		["completed", [progress(2, true)]],
		["same page", [progress(3)]],
	])("blocks %s", (_name, heads) => {
		const result = capturePage(sample, { viewer, document, bookId: "book", page: 3 }, heads, 2000);
		expect(result.save).toBe(false);
		expect(result.sample.handled).toBe(true);
	});

	it("blocks a lower page on the first observation but allows intentional navigation", () => {
		const first = capturePage({ ...sample, page: 1, moved: false }, { viewer, document, bookId: "book", page: 2 }, [progress(5)], 0);
		expect(first.save).toBe(false);
		expect(capturePage(first.sample, { viewer, document, bookId: "book", page: 2 }, [progress(5)], 2000).save).toBe(true);
		const lower = capturePage(undefined, { viewer, document, bookId: "book", page: 4 }, [progress(5)], 0);
		expect(capturePage(lower.sample, { viewer, document, bookId: "book", page: 4 }, [progress(5)], 2000).save).toBe(false);
	});
});
