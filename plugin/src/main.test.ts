import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LibraryPlugin from "./main";
import { Platform, type TFile } from "obsidian";
import { type Book, referencePath } from "./model";
import { CatalogPendingError, RemoteLibraryProvider } from "./remote";
import { LibraryView } from "./view";

const requestUrl = vi.hoisted(() => vi.fn());

vi.mock("obsidian", () => ({
	ItemView: class {},
	TFolder: class {},
	Notice: class {},
	Platform: { isMobile: false },
	Plugin: class {},
	PluginSettingTab: class {},
	requestUrl,
}));

afterEach(() => {
	requestUrl.mockReset();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

beforeEach(() => {
	vi.stubGlobal("window", globalThis);
});

it("distinguishes a pending catalog from an unreachable server", async () => {
	const origin = "https://library.example";
	requestUrl.mockResolvedValueOnce({ status: 200, json: { version: "0.2.1", catalogReady: false } });
	await expect(new RemoteLibraryProvider(origin).checkVersion()).rejects.toBeInstanceOf(CatalogPendingError);

	requestUrl.mockRejectedValueOnce(new Error("Network error"));
	await expect(new RemoteLibraryProvider(origin).checkVersion()).rejects.toThrow(
		"Open https://library.example/health on this device and check access to the private network and whether the device trusts the HTTPS certificate.",
	);
});

it("reads a complete paginated catalog and restarts once when the version changes", async () => {
	const origin = "https://library.example";
	requestUrl
		.mockResolvedValueOnce({ status: 200, json: { version: "old", nextCursor: "old:100", books: [] } })
		.mockResolvedValueOnce({ status: 409 })
		.mockResolvedValueOnce({ status: 200, json: { version: "new", nextCursor: "new:100", books: [] } })
		.mockResolvedValueOnce({ status: 200, json: { version: "new", nextCursor: "", books: [] } });
	await expect(new RemoteLibraryProvider(origin).readCatalog()).resolves.toEqual({ version: "new", books: [] });
	expect(requestUrl.mock.calls.map(([request]) => request.url)).toEqual([
		origin + "/api/v1/books",
		origin + "/api/v1/books?cursor=old%3A100",
		origin + "/api/v1/books",
		origin + "/api/v1/books?cursor=new%3A100",
	]);
});

it("bounds total catalog page requests across version retries", async () => {
	let requests = 0;
	requestUrl.mockImplementation(async () => {
		requests++;
		if (requests === 250) return { status: 409 };
		return { status: 200, json: { version: "catalog", nextCursor: String(requests), books: [] } };
	});
	await expect(new RemoteLibraryProvider("https://library.example").readCatalog()).rejects.toThrow("500 page requests");
	expect(requestUrl).toHaveBeenCalledTimes(500);
});

it("rejects catalogs over the book limit before processing the page", async () => {
	requestUrl.mockResolvedValue({ status: 200, json: {
		version: "catalog", nextCursor: "", books: new Array(50_001).fill(null),
	} });
	await expect(new RemoteLibraryProvider("https://library.example").readCatalog()).rejects.toThrow("50,000 books");
});

it.each([
	{
		name: "health",
		start: (provider: RemoteLibraryProvider) => provider.checkVersion(),
		response: { status: 200, json: { version: "0.2.1", catalogReady: true, catalogVersion: "v1" } },
	},
	{
		name: "catalog page",
		start: (provider: RemoteLibraryProvider) => provider.readCatalog(),
		response: { status: 200, json: { version: "v1", nextCursor: "", books: [] } },
	},
	{
		name: "PDF HEAD",
		start: (provider: RemoteLibraryProvider) => provider.checkPDF("https://library.example/book.pdf"),
		response: { status: 200, headers: { "content-type": "application/pdf" } },
	},
	{
		name: "missing-book removal",
		start: (provider: RemoteLibraryProvider) => provider.deleteMissingBook("12345678-1234-1234-1234-123456789abc", "v1"),
		response: { status: 200 },
	},
])("times out $name and blocks retries until its request settles", async ({ start, response }) => {
	vi.useFakeTimers();
	let finishRequest!: (value: unknown) => void;
	requestUrl.mockReturnValueOnce(new Promise(resolve => { finishRequest = resolve; }));
	const provider = new RemoteLibraryProvider("https://library.example");
	const pending = start(provider);
	const timedOut = expect(pending).rejects.toThrow("timed out after 15 seconds");
	await vi.advanceTimersByTimeAsync(15_000);
	await timedOut;
	await expect(start(new RemoteLibraryProvider("https://library.example"))).rejects.toThrow("previous request to this server is still pending");
	expect(requestUrl).toHaveBeenCalledTimes(1);

	finishRequest(response);
	await Promise.resolve();
	await Promise.resolve();
	requestUrl.mockResolvedValueOnce(response);
	await start(new RemoteLibraryProvider("https://library.example"));
	expect(requestUrl).toHaveBeenCalledTimes(2);
});

it("caps unresolved remote requests across different server origins", async () => {
	vi.useFakeTimers();
	const finishRequests: ((value: unknown) => void)[] = [];
	requestUrl.mockImplementation(() => new Promise(resolve => { finishRequests.push(resolve); }));
	const operations = Array.from({ length: 4 }, (_, index) => new RemoteLibraryProvider(`https://library-${index}.example`).checkVersion());
	await Promise.resolve();
	const capped = expect(new RemoteLibraryProvider("https://library-extra.example").checkVersion()).rejects.toThrow("Too many remote requests are still pending");
	await capped;
	expect(requestUrl).toHaveBeenCalledTimes(4);

	for (const finish of finishRequests) finish({ status: 200, json: { version: "0.2.1", catalogReady: true } });
	await Promise.all(operations);
});

it("releases a stalled refresh after its shared deadline and keeps the previous catalog", async () => {
	vi.useFakeTimers();
	const origin = "https://library.example";
	const library = new LibraryPlugin({} as never, {} as never);
	const saveSnapshot = vi.fn();
	Object.assign(library, {
		origin,
		app: { workspace: { getLeavesOfType: () => [] } },
		storage: {
			snapshot: async () => ({ origin, version: "previous", books: [] }),
			personals: () => new Map(),
			saveSnapshot,
		},
	});
	await (library as unknown as { loadSnapshot(): Promise<void> }).loadSnapshot();
	const previousBooks = library.books;
	let pages = 0;
	let finishPage!: (value: unknown) => void;
	requestUrl.mockImplementation(({ url }) => {
		if (url.endsWith("/health")) {
			return new Promise(resolve => setTimeout(() => resolve({
				status: 200, json: { version: "1", catalogReady: true, catalogVersion: "new" },
			}), 14_000));
		}
		pages++;
		if (pages === 4) return new Promise(resolve => { finishPage = resolve; });
		return new Promise(resolve => setTimeout(() => resolve({
			status: 200, json: { version: "new", nextCursor: "next" + pages, books: [] },
		}), 14_000));
	});
	const refresh = library.refresh();
	await vi.advanceTimersByTimeAsync(60_000);
	expect(library.busy).toBe(false);
	await refresh;

	expect(library.error).toContain("timed out after 60 seconds");
	expect(library.books).toBe(previousBooks);
	expect(saveSnapshot).not.toHaveBeenCalled();
	finishPage({ status: 200, json: { version: "new", nextCursor: "next4", books: [] } });
	await vi.advanceTimersByTimeAsync(0);
	expect(requestUrl).toHaveBeenCalledTimes(5);
	expect(library.books).toBe(previousBooks);
	expect(saveSnapshot).not.toHaveBeenCalled();
});

it("skips the catalog download and snapshot write when the server version matches", async () => {
	const origin = "https://library.example";
	const library = new LibraryPlugin({} as never, {} as never);
	const saveSnapshot = vi.fn();
	Object.assign(library, {
		origin,
		app: { workspace: { getLeavesOfType: () => [] } },
		storage: {
			snapshot: async () => ({ origin, version: "same", books: [] }),
			personals: () => new Map(),
			reconcileReferences: vi.fn(),
			reconcileHiddenReferences: vi.fn(),
			saveSnapshot,
		},
	});
	await (library as unknown as { loadSnapshot(): Promise<void> }).loadSnapshot();
	requestUrl.mockResolvedValue({ status: 200, json: { version: "0.2.1", catalogReady: true, catalogVersion: "same" } });
	await library.refresh();

	expect(requestUrl).toHaveBeenCalledExactlyOnceWith({ url: origin + "/health", throw: false });
	expect(saveSnapshot).not.toHaveBeenCalled();
	expect(library.connected).toBe(true);
});

it("polls only open library views and uses the active source", () => {
	const library = new LibraryPlugin({} as never, {} as never);
	const view = new LibraryView({} as never, library);
	const leaves = vi.fn().mockReturnValue([]);
	const refresh = vi.spyOn(library, "refresh").mockResolvedValue();
	Object.assign(library, { layoutReady: true, origin: "https://library.example", app: { workspace: { getLeavesOfType: leaves } } });
	const poll = (local: boolean) => (library as unknown as { refreshOpenLibrary(local: boolean): void }).refreshOpenLibrary(local);
	poll(false);
	expect(refresh).not.toHaveBeenCalled();
	leaves.mockReturnValue([{ view }]);
	Object.assign(view, { isRenderingEnabled: true });
	poll(true);
	expect(refresh).not.toHaveBeenCalled();
	poll(false);
	expect(refresh).toHaveBeenCalledTimes(1);
	library.localFolder = "/books";
	poll(false);
	poll(true);
	expect(refresh).toHaveBeenCalledTimes(2);
});

it("reconciles missing remote records only after a successful catalog read", async () => {
	const origin = "https://library.example";
	const id = "12345678-1234-1234-1234-123456789abc";
	const book = {
		id, title: "Book", category: "Test", sizeBytes: 100, format: "pdf",
		readUrl: origin + "/api/v1/books/" + id + "/file",
		availability: "missing", etag: "", lastModified: "",
	};
	const library = new LibraryPlugin({} as never, {} as never);
	const reconcileReferences = vi.fn();
	const ensureReference = vi.fn();
	Object.assign(library, {
		origin,
		app: { workspace: { getLeavesOfType: () => [] } },
		storage: { personals: () => new Map(), deletedBookIds: () => new Set(), reconcileReferences,
			ensureReference, saveSnapshot: vi.fn() },
		books: [{ ...book, availability: "available" }],
	});
	requestUrl.mockResolvedValueOnce({ status: 200, json: { version: "1", catalogReady: false } });
	await library.refresh();
	expect(reconcileReferences).not.toHaveBeenCalled();
	expect(library.books[0].availability).toBe("available");

	requestUrl.mockResolvedValueOnce({ status: 200, json: { version: "1", catalogReady: true, catalogVersion: "2" } });
	requestUrl.mockResolvedValueOnce({ status: 200, json: { version: "2", nextCursor: "", books: [book] } });
	const updating = library.refresh();
	expect(library.refresh()).toBe(updating);
	await updating;
	expect(library.books).toEqual([book]);
	expect(ensureReference).not.toHaveBeenCalled();
	expect(reconcileReferences).toHaveBeenCalledOnce();
	const [books, owns] = reconcileReferences.mock.calls[0];
	expect(books).toEqual([book]);
	expect(owns(id, book.readUrl)).toBe(true);
	expect(owns(id, book.readUrl.replace(origin, "https://other.example"))).toBe(false);
});

it("restores a hidden remote book when its content etag changes", async () => {
	const origin = "https://library.example";
	const id = "12345678-1234-1234-1234-123456789abc";
	const previous = { id, title: "Book", category: "Test", sizeBytes: 100, format: "pdf" as const,
		readUrl: origin + "/api/v1/books/" + id + "/file", availability: "available" as const,
		etag: '"old"', lastModified: "2026-12-01T00:00:00Z" };
	const next = { ...previous, etag: '"new"', lastModified: "2026-12-02T00:00:00Z" };
	const restoreDeletedBook = vi.fn().mockResolvedValue(undefined);
	const library = new LibraryPlugin({} as never, {} as never);
	Object.assign(library, {
		origin, books: [previous], catalogIdentity: { origin, version: "old" },
		storage: {
			deletedBookIds: () => new Set([id]), restoreDeletedBook,
			reconcileReferences: vi.fn(), personals: () => new Map(),
		},
	});
	const provider = { ownsReference: () => true } as unknown as RemoteLibraryProvider;
	await (library as unknown as { publishRemoteCatalog(origin: string, state: { version: string; books: Book[] }, provider: RemoteLibraryProvider): Promise<void> })
		.publishRemoteCatalog(origin, { version: "new", books: [next] }, provider);

	expect(restoreDeletedBook).toHaveBeenCalledExactlyOnceWith(id);
	expect(library.books).toEqual([next]);
});

it("keeps a hidden remote book deleted when its etag is unchanged", async () => {
	const origin = "https://library.example";
	const id = "12345678-1234-1234-1234-123456789abc";
	const book = { id, title: "Book", category: "Test", sizeBytes: 100, format: "pdf" as const,
		readUrl: origin + "/api/v1/books/" + id + "/file", availability: "available" as const,
		etag: '"same"', lastModified: "2026-12-01T00:00:00Z" };
	const restoreDeletedBook = vi.fn();
	const library = new LibraryPlugin({} as never, {} as never);
	Object.assign(library, {
		origin, books: [book], catalogIdentity: { origin, version: "old" },
		storage: { deletedBookIds: () => new Set([id]), restoreDeletedBook,
			reconcileReferences: vi.fn(), personals: () => new Map() },
	});
	const provider = { ownsReference: () => true } as unknown as RemoteLibraryProvider;
	await (library as unknown as { publishRemoteCatalog(origin: string, state: { version: string; books: Book[] }, provider: RemoteLibraryProvider): Promise<void> })
		.publishRemoteCatalog(origin, { version: "new", books: [{ ...book }] }, provider);

	expect(restoreDeletedBook).not.toHaveBeenCalled();
});

it("restores a previously missing hidden book when it returns with the same etag", async () => {
	const origin = "https://library.example";
	const id = "12345678-1234-1234-1234-123456789abc";
	const previous = { id, title: "Book", category: "Test", sizeBytes: 100, format: "pdf" as const,
		readUrl: origin + "/api/v1/books/" + id + "/file", availability: "missing" as const,
		etag: '"same"', lastModified: "2026-12-01T00:00:00Z" };
	const next = { ...previous, availability: "available" as const };
	const restoreDeletedBook = vi.fn().mockResolvedValue(undefined);
	const library = new LibraryPlugin({} as never, {} as never);
	Object.assign(library, { origin, books: [previous], catalogIdentity: { origin, version: "old" },
		storage: { deletedBookIds: () => new Set([id]), restoreDeletedBook, reconcileReferences: vi.fn(), personals: () => new Map() } });
	await (library as unknown as { publishRemoteCatalog(origin: string, state: { version: string; books: Book[] }, provider: RemoteLibraryProvider): Promise<void> })
		.publishRemoteCatalog(origin, { version: "new", books: [next] }, { ownsReference: () => true } as unknown as RemoteLibraryProvider);
	expect(restoreDeletedBook).toHaveBeenCalledExactlyOnceWith(id);
	expect(library.books).toEqual([next]);
});

it("deletes missing remote entries with a version-conditional request", async () => {
	requestUrl.mockResolvedValueOnce({ status: 200 });
	const origin = "https://library.example";
	const id = "12345678-1234-1234-1234-123456789abc";
	await new RemoteLibraryProvider(origin).deleteMissingBook(id, "catalog-version");
	expect(requestUrl).toHaveBeenCalledExactlyOnceWith({
		url: origin + "/api/v1/books/" + id, method: "DELETE", headers: { "If-Match": "catalog-version" }, throw: false,
	});
});

it("keeps a missing book when its remote deletion times out and responds late", async () => {
	vi.useFakeTimers();
	const origin = "https://library.example";
	const book: Book = {
		id: "12345678-1234-1234-1234-123456789abc", title: "Missing", category: "Test", sizeBytes: 100,
		format: "pdf", readUrl: origin + "/api/v1/books/12345678-1234-1234-1234-123456789abc/file",
		availability: "missing", etag: "tag", lastModified: "2026-12-01T00:00:00Z",
	};
	let finishDelete!: (value: unknown) => void;
	requestUrl.mockResolvedValueOnce({ status: 200, json: { version: "v1", nextCursor: "", books: [book] } });
	requestUrl.mockReturnValueOnce(new Promise(resolve => { finishDelete = resolve; }));
	const deleteFromLibrary = vi.fn();
	const library = new LibraryPlugin({} as never, {} as never);
	Object.assign(library, {
		origin, books: [book], storage: { deleteFromLibrary },
		app: { workspace: { getLeavesOfType: () => [] } },
	});
	const removal = library.removeMissingBook(book);
	const timedOut = expect(removal).rejects.toThrow("timed out after 15 seconds");
	await vi.advanceTimersByTimeAsync(15_000);
	await timedOut;
	expect(deleteFromLibrary).not.toHaveBeenCalled();
	expect(library.books).toEqual([book]);

	finishDelete({ status: 200 });
	await Promise.resolve();
	await Promise.resolve();
	expect(deleteFromLibrary).not.toHaveBeenCalled();
	expect(library.books).toEqual([book]);
});

it("permanently removes a missing local entry while keeping its other vault state untouched", async () => {
	const book: Book = { id: "12345678-1234-1234-1234-123456789abc", source: "local", title: "Missing",
		category: "Test", sizeBytes: 100, format: "pdf", readUrl: "file:///books/missing.pdf", availability: "missing",
		etag: "tag", lastModified: "2026-01-01T00:00:00Z" };
	const key = "obsidian-library-local-catalog:/books";
	const snapshot = { books: [book], lastSuccessfulScan: 100 };
	const saveLocalStorage = vi.fn();
	const deleteFromLibrary = vi.fn().mockResolvedValue(undefined);
	const library = new LibraryPlugin({} as never, {} as never);
	Object.assign(library, {
		localFolder: "/books", books: [book],
		app: { loadLocalStorage: (candidate: string) => candidate === key ? snapshot : undefined,
			saveLocalStorage, workspace: { getLeavesOfType: () => [] } },
		storage: { deleteFromLibrary },
	});
	await library.removeMissingBook(book);
	expect(saveLocalStorage).toHaveBeenCalledExactlyOnceWith(key, { ...snapshot, books: [] });
	expect(deleteFromLibrary).toHaveBeenCalledExactlyOnceWith(book);
	expect(library.books).toEqual([]);
});

it("prepares the reference while checking the PDF and waits for both before opening", async () => {
	const book = { id: "12345678-1234-1234-1234-123456789abc", readUrl: "https://library.example/book.pdf", availability: "available" };
	const file = { path: referencePath(book.id) };
	type Response = { status: number; headers: Record<string, string> };
	let respond!: (response: Response) => void;
	requestUrl.mockReturnValue(new Promise<Response>(resolve => { respond = resolve; }));
	const ensureReference = vi.fn().mockResolvedValue(file);
	const openFile = vi.fn().mockResolvedValue(undefined);
	const library = new LibraryPlugin({} as never, {} as never);
	Object.assign(library, {
		books: [book],
		app: { workspace: { getLeaf: () => ({ openFile }) } },
		storage: { personals: () => new Map(), folderReference: () => undefined, ensureReference },
	});

	const opening = library.openBook(book as Parameters<LibraryPlugin["openBook"]>[0]);
	expect(ensureReference).toHaveBeenCalledExactlyOnceWith(book, undefined);
	expect(openFile).not.toHaveBeenCalled();
	respond({ status: 200, headers: { "content-type": "application/pdf" } });
	await opening;
	expect(openFile).toHaveBeenCalledExactlyOnceWith(file, { active: true });
});

it("does not open a remote PDF after its HEAD request times out, even if it responds later", async () => {
	vi.useFakeTimers();
	const book = { id: "12345678-1234-1234-1234-123456789abc", readUrl: "https://library.example/book.pdf", availability: "available" };
	const file = { path: referencePath(book.id) };
	let finishRequest!: (value: unknown) => void;
	requestUrl.mockReturnValue(new Promise(resolve => { finishRequest = resolve; }));
	const ensureReference = vi.fn().mockResolvedValue(file);
	const openFile = vi.fn().mockResolvedValue(undefined);
	const library = new LibraryPlugin({} as never, {} as never);
	Object.assign(library, {
		books: [book], app: { workspace: { getLeaf: () => ({ openFile }) } },
		storage: { personals: () => new Map(), folderReference: () => undefined, ensureReference },
	});
	const opening = library.openBook(book as Parameters<LibraryPlugin["openBook"]>[0]);
	const timedOut = expect(opening).rejects.toThrow("timed out after 15 seconds");
	await vi.advanceTimersByTimeAsync(15_000);
	await timedOut;
	expect(openFile).not.toHaveBeenCalled();

	finishRequest({ status: 200, headers: { "content-type": "application/pdf" } });
	await Promise.resolve();
	await Promise.resolve();
	expect(openFile).not.toHaveBeenCalled();
});

it("saves a settled PDF++ page once and preserves progress when the reader reopens at page one", async () => {
	vi.useFakeTimers();
	const id = "12345678-1234-1234-1234-123456789abc";
	const file = { path: referencePath(id) };
	const viewer = { currentPageNumber: 240, pdfDocument: {} };
	vi.stubGlobal("window", { pdfPlus: { lib: {
		getPDFView: () => ({ file }),
		getPDFViewer: () => viewer,
	} } });
	const library = new LibraryPlugin({} as never, {} as never);
	const saveProgress = vi.fn().mockResolvedValue(undefined);
	const progress = vi.fn().mockReturnValue(new Map());
	Object.assign(library, {
		app: { workspace: { getActiveFile: () => file } },
		storage: { personals: () => new Map(), progress, saveProgress, referencePath },
		books: [{ id, pageCount: 400 }],
	});
	const sample = () => (library as unknown as { saveViewerPage(): Promise<void> }).saveViewerPage();
	await sample();
	vi.advanceTimersByTime(1999);
	await sample();
	expect(saveProgress).not.toHaveBeenCalled();
	vi.advanceTimersByTime(1);
	await sample();
	await sample();
	expect(saveProgress).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ bookId: id, page: 240 }));

	progress.mockReturnValue(new Map([[id, [saveProgress.mock.calls[0][0]]]]));
	viewer.pdfDocument = {};
	viewer.currentPageNumber = 1;
	await sample();
	vi.advanceTimersByTime(2000);
	await sample();
	expect(saveProgress).toHaveBeenCalledTimes(1);
});

it.each(["remote", "local"])("rejects copying the link from a stale %s menu", async source => {
	const library = new LibraryPlugin({} as never, {} as never);
	const ensureReference = vi.fn();
	Object.assign(library, { storage: { ensureReference } });
	const book = {
		id: "12345678-1234-1234-1234-123456789abc", title: "Book", category: "Test", format: "pdf",
		availability: "available", sizeBytes: 10, etag: "tag", lastModified: "2026-01-01T00:00:00Z",
		readUrl: source === "local" ? "file:///Books/Book.pdf" : "https://library.example/file",
		...(source === "local" ? { source: "local" as const } : {}),
	} as const;
	await expect(library.copyLink(book)).rejects.toThrow("no longer available");
	expect(ensureReference).not.toHaveBeenCalled();
});

it.each(["before", "during"])("processes a snapshot queued %s a failed refresh", async order => {
	const origin = "https://library.example";
	const library = new LibraryPlugin({} as never, {} as never);
	const sync = library as unknown as { snapshotDirty: boolean; flushSnapshot(): Promise<void> };
	const books: never[] = [];
	const state = { origin, version: "sync-version", books };
	let finishRead!: (value: unknown) => void;
	const snapshot = vi.fn().mockResolvedValue(state);
	if (order === "before") snapshot.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
	Object.assign(library, {
		origin, app: { workspace: { getLeavesOfType: () => [] } },
		storage: { snapshot, reconcileHiddenReferences: vi.fn() },
	});
	let failRequest!: (error: Error) => void;
	requestUrl.mockImplementation(() => new Promise((_, reject) => { failRequest = reject; }));
	const notify = () => {
		sync.snapshotDirty = true;
		return sync.flushSnapshot();
	};
	let pending = Promise.resolve();
	if (order === "before") pending = notify();
	const refresh = library.refresh();
	if (order === "before") {
		finishRead(state);
		await pending;
	} else {
		await notify();
		expect(snapshot).not.toHaveBeenCalled();
	}
	failRequest(new Error("Offline"));
	await refresh;
	expect(library.books).toBe(books);
	expect(snapshot).toHaveBeenCalledTimes(order === "before" ? 2 : 1);
});

it("keeps an online catalog when a superseded opaque snapshot arrives", async () => {
	const origin = "https://library.example";
	const library = new LibraryPlugin({} as never, {} as never);
	const sync = library as unknown as { loadSnapshot(): Promise<void> };
	const oldBooks: never[] = [];
	const oldState = { origin, version: "z-opaque", books: oldBooks };
	const snapshot = vi.fn().mockResolvedValue(oldState);
	Object.assign(library, {
		origin, app: { workspace: { getLeavesOfType: () => [] } },
		storage: { snapshot, reconcileHiddenReferences: vi.fn(), reconcileReferences: vi.fn(), saveSnapshot: vi.fn() },
	});
	await sync.loadSnapshot();
	expect(library.books).toBe(oldBooks);
	requestUrl
		.mockResolvedValueOnce({ status: 200, json: { version: "1", catalogReady: true, catalogVersion: "a-opaque" } })
		.mockResolvedValueOnce({ status: 200, json: { version: "a-opaque", books: [], nextCursor: "" } });
	await library.refresh();
	const onlineBooks = library.books;
	expect(onlineBooks).not.toBe(oldBooks);
	requestUrl.mockRejectedValueOnce(new Error("Offline"));
	await library.refresh();
	await sync.loadSnapshot();
	expect(library.books).toBe(onlineBooks);
	snapshot.mockResolvedValueOnce({ ...oldState, origin: "https://other.example", version: "unknown" });
	await sync.loadSnapshot();
	expect(library.books).toBe(onlineBooks);
});

it.each(["desktop", "mobile"] as const)("opens the saved study note on %s when the PDF cannot be opened", async platform => {
	const library = new LibraryPlugin({} as never, {} as never);
	const note = { path: "Study/Notes/Chapter 1.md" } as TFile;
	const book = { availability: "available" } as Book;
	const openPDF = vi.fn().mockRejectedValue(new Error("PDF offline"));
	const openFile = vi.fn().mockRejectedValueOnce(new Error("Tab unavailable")).mockResolvedValueOnce(undefined);
	const createStudyNote = vi.fn().mockResolvedValue(note);
	Platform.isMobile = platform === "mobile";
	Object.assign(library, {
		app: { workspace: { getLeaf: () => ({ openFile }), createLeafBySplit: vi.fn() } },
		openPDF,
		storage: { note: vi.fn().mockResolvedValue({ path: "Study/Notes/Record.md" }), createStudyNote },
	});
	try {
		const saved = await library.createStudyNote(book, "Chapter 1");
		await expect(library.openStudyNote(saved, book, 8)).rejects.toThrow("Tab unavailable");
		await library.openStudyNote(saved);
		expect(openFile).toHaveBeenCalledTimes(2);
		expect(openFile).toHaveBeenLastCalledWith(note, { active: true });
		expect(openPDF).toHaveBeenCalledTimes(platform === "mobile" ? 0 : 1);
		expect(createStudyNote).toHaveBeenCalledOnce();
	} finally {
		Platform.isMobile = false;
	}
});

it("retains the complete offline catalog when two paginated attempts are invalidated", async () => {
	const origin = "https://library.example";
	const library = new LibraryPlugin({} as never, {} as never);
	const id = "12345678-1234-1234-1234-123456789abc";
	const book: Book = { id, title: "Cached", category: "Test", format: "pdf", sizeBytes: 64, etag: "tag",
		lastModified: "2026-01-01T00:00:00Z", availability: "missing", readUrl: origin + "/api/v1/books/" + id + "/file" };
	const cached = { schema: 1, origin, version: "cached", books: [book] };
	const saveSnapshot = vi.fn();
	const reconcileReferences = vi.fn();
	Object.assign(library, {
		origin, app: { workspace: { getLeavesOfType: () => [] } },
		storage: { snapshot: async () => cached, saveSnapshot, reconcileReferences, reconcileHiddenReferences: vi.fn(),
			personals: () => new Map(), deletedBookIds: () => new Set() },
	});
	await (library as unknown as { loadSnapshot(): Promise<void> }).loadSnapshot();
	requestUrl
		.mockResolvedValueOnce({ status: 200, json: { version: "1", catalogReady: true, catalogVersion: "first" } })
		.mockResolvedValueOnce({ status: 200, json: { version: "first", books: [], nextCursor: "first:100" } })
		.mockResolvedValueOnce({ status: 409 })
		.mockResolvedValueOnce({ status: 200, json: { version: "second", books: [], nextCursor: "second:100" } })
		.mockResolvedValueOnce({ status: 409 });
	await library.refresh();
	expect(requestUrl).toHaveBeenCalledTimes(5);
	expect(library.books).toBe(cached.books);
	expect(library.error).toMatch(/consistent catalog version/);
	expect(saveSnapshot).not.toHaveBeenCalled();
	expect(reconcileReferences).not.toHaveBeenCalled();
});

it("updates the open library on the next remote poll after publication", async () => {
	vi.useFakeTimers();
	vi.stubGlobal("window", { setInterval, clearTimeout, setTimeout });
	const origin = "https://library.example";
	const library = new LibraryPlugin({} as never, {} as never);
	const view = new LibraryView({} as never, library);
	Object.assign(view, { isRenderingEnabled: true });
	const render = vi.spyOn(view, "render").mockResolvedValue();
	let layoutReady!: () => void;
	const id = "12345678-1234-1234-1234-123456789abc";
	const book: Book = { id, title: "Arrival", category: "Test", format: "pdf", sizeBytes: 64, etag: "tag",
		lastModified: "2026-01-01T00:00:00Z", availability: "available", readUrl: origin + "/api/v1/books/" + id + "/file" };
	let published = false;
	requestUrl.mockImplementation(({ url }) => {
		const version = published ? "published" : "initial";
		return Promise.resolve({ status: 200, json: url.endsWith("/health")
			? { version: "1", catalogReady: true, catalogVersion: version }
			: { version, books: published ? [book] : [], nextCursor: "" } });
	});
	Object.assign(library, {
		loadData: async () => ({ origin }),
		registerView: vi.fn(), addRibbonIcon: vi.fn(), addCommand: vi.fn(), addSettingTab: vi.fn(),
		registerEvent: vi.fn(), registerInterval: vi.fn(),
		app: {
			loadLocalStorage: () => undefined, saveLocalStorage: vi.fn(),
			vault: { getAbstractFileByPath: () => undefined, on: vi.fn() },
			metadataCache: { on: vi.fn() },
			workspace: { getLeavesOfType: () => [{ view }], getActiveFile: () => undefined,
				onLayoutReady: (ready: () => void) => { layoutReady = ready; } },
		},
	});
	await library.onload();
	Object.assign(library, {
		storage: { snapshot: async () => undefined, saveSnapshot: vi.fn(), reconcileReferences: vi.fn(),
			personals: () => new Map(), deletedBookIds: () => new Set(), ensureReference: vi.fn() },
	});
	try {
		layoutReady();
		await vi.advanceTimersByTimeAsync(0);
		expect(library.books).toEqual([]);
		render.mockClear();
		published = true;
		await vi.advanceTimersByTimeAsync(59_999);
		expect(library.books).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		expect(library.books).toEqual([book]);
		expect(render).toHaveBeenCalled();
	} finally {
		library.onunload();
		vi.clearAllTimers();
	}
});

