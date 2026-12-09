import { beforeEach, expect, it, vi } from "vitest";
import fixture from "../../contracts/catalog-contract.json";
import { CatalogPendingError, RemoteLibraryProvider } from "./remote";

const requestUrl = vi.hoisted(() => vi.fn());

vi.mock("obsidian", () => ({ requestUrl }));

beforeEach(() => {
	vi.stubGlobal("window", globalThis);
});

it("consumes the shared complete, paginated catalog contract", async () => {
	const origin = "https://library.example";
	requestUrl
		.mockResolvedValueOnce({ status: 200, json: fixture.pages[0] })
		.mockResolvedValueOnce({ status: 200, json: fixture.pages[1] });

	await expect(new RemoteLibraryProvider(origin).readCatalog()).resolves.toEqual({
		version: fixture.health.catalogVersion,
		books: fixture.pages.flatMap(page => page.books),
	});
	expect(requestUrl.mock.calls.map(([request]) => request.url)).toEqual([
		origin + "/api/v1/books",
		origin + "/api/v1/books?cursor=" + encodeURIComponent(fixture.pages[0].nextCursor),
	]);
	const books = fixture.pages.flatMap(page => page.books);
	expect(new Set(books.map(book => book.id)).size).toBe(books.length);
	expect(books.some(book => book.availability === "missing")).toBe(true);
});

it("keeps pending health distinct from an unavailable catalog", async () => {
	requestUrl.mockResolvedValueOnce({ status: 200, json: fixture.pendingHealth });
	await expect(new RemoteLibraryProvider("https://library.example").checkVersion())
		.rejects.toBeInstanceOf(CatalogPendingError);

	requestUrl.mockResolvedValueOnce({ status: fixture.partialResponseStatus });
	await expect(new RemoteLibraryProvider("https://library.example").readCatalog())
		.rejects.toThrow("Catalog request failed (HTTP 503)");
});

it("restarts the shared contract after a stale cursor", async () => {
	requestUrl
		.mockResolvedValueOnce({ status: 200, json: fixture.pages[0] })
		.mockResolvedValueOnce({ status: fixture.staleCursorStatus })
		.mockResolvedValueOnce({ status: 200, json: fixture.pages[0] })
		.mockResolvedValueOnce({ status: 200, json: fixture.pages[1] });

	await expect(new RemoteLibraryProvider("https://library.example").readCatalog())
		.resolves.toMatchObject({ version: fixture.health.catalogVersion });
});

