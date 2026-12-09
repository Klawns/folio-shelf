import type { Book } from "./model";

export const MISSING_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export function pausedDuration(lastSuccessfulScan: number | undefined, pausedAt: number | undefined, now: number, interval: number): number {
	if (pausedAt !== undefined) return Math.max(0, now - pausedAt);
	if (lastSuccessfulScan === undefined || now - lastSuccessfulScan <= interval * 2) return 0;
	return Math.max(0, now - (lastSuccessfulScan + interval));
}

export function reconcileMissingBooks(current: Book[], previous: Book[], now: number, pausedFor: number): Book[] {
	const found = new Set(current.map(book => book.id));
	const books: Book[] = current.map(book => ({ ...book, availability: "available", missingSince: undefined }));
	for (const old of previous) {
		if (found.has(old.id)) continue;
		const previousMissingSince = old.availability === "missing" && old.missingSince
			? Date.parse(old.missingSince) : Number.NaN;
		const missingSince = Number.isFinite(previousMissingSince) ? previousMissingSince + pausedFor : now;
		if (now - missingSince >= MISSING_RETENTION_MS) continue;
		books.push({ ...old, availability: "missing", missingSince: new Date(missingSince).toISOString() });
	}
	return books;
}
