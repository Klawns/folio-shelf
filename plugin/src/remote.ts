import { requestUrl } from "obsidian";
import { Book, validBooks } from "./model";

import type { LibraryProvider } from "./provider";

export class CatalogPendingError extends Error {}

const MAX_CATALOG_PAGES = 500;
const MAX_CATALOG_BOOKS = 50_000;
const CATALOG_TIMEOUT_MS = 60_000;
const REMOTE_REQUEST_TIMEOUT_MS = 15_000;
const MAX_PENDING_REMOTE_REQUESTS = 4;
// Obsidian's requestUrl has no abort signal, so a timeout releases the caller but not the transport.
const REMOTE_REQUEST_TIMEOUT_MESSAGE = "Remote request timed out after 15 seconds. "
	+ "Obsidian does not cancel this request; retry after it finishes.";

type RemoteResponse = Awaited<ReturnType<typeof requestUrl>>;
const pendingRequests = new Map<string, Set<Promise<RemoteResponse>>>();
const timedOutOrigins = new Set<string>();

type CatalogRequest = (path: string, method?: string, headers?: Record<string, string>) => ReturnType<typeof requestServer>;

async function requestServer(
	origin: string,
	path: string,
	method = "GET",
	headers?: Record<string, string>,
	timeoutMs = REMOTE_REQUEST_TIMEOUT_MS,
	timeoutMessage = REMOTE_REQUEST_TIMEOUT_MESSAGE,
) {
	const requestOrigin = new URL(origin).origin;
	if (timedOutOrigins.has(requestOrigin)) {
		throw new Error("A previous request to this server is still pending after a timeout. Retry after it finishes.");
	}
	const pending = [...pendingRequests.values()].reduce((total, requests) => total + requests.size, 0);
	if (pending >= MAX_PENDING_REMOTE_REQUESTS) {
		throw new Error("Too many remote requests are still pending. Wait for them to finish before retrying.");
	}
	const request = Promise.resolve().then(() => requestUrl({
		url: new URL(path, origin).href,
		...(method !== "GET" ? { method } : {}),
		...(headers ? { headers } : {}),
		throw: false,
	}));
	const requests = pendingRequests.get(requestOrigin) ?? new Set<Promise<RemoteResponse>>();
	requests.add(request);
	pendingRequests.set(requestOrigin, requests);
	const release = () => {
		const current = pendingRequests.get(requestOrigin);
		current?.delete(request);
		if (!current?.size) {
			pendingRequests.delete(requestOrigin);
			timedOutOrigins.delete(requestOrigin);
		}
	};
	void request.then(release, release);
	let timer: number | undefined;
	const timeoutError = new Error(timeoutMessage);
	try {
		return await Promise.race([
			request,
			new Promise<never>((_, reject) => {
				timer = window.setTimeout(() => {
					timedOutOrigins.add(requestOrigin);
					reject(timeoutError);
				}, timeoutMs);
			}),
		]);
	} catch (error) {
		if (error === timeoutError) throw error;
		throw new Error(`Could not reach the library server. Open ${origin}/health on this device and check access to the private network and whether the device trusts the HTTPS certificate.`);
	} finally {
		window.clearTimeout(timer);
	}
}

async function checkServer(request: CatalogRequest): Promise<string | undefined> {
	const response = await request("/health");
	if (response.status !== 200 || typeof response.json?.version !== "string") {
		throw new Error("Unexpected server response (HTTP " + response.status + ").");
	}
	if (response.json.catalogReady !== true) {
		throw new CatalogPendingError("The server is reachable. The library is indexing or the disk is unavailable. Try again after indexing finishes.");
	}
	const catalogVersion: unknown = response.json.catalogVersion;
	return typeof catalogVersion === "string" && catalogVersion ? catalogVersion : undefined;
}

async function fetchCatalog(origin: string, request: CatalogRequest): Promise<{ version: string; books: Book[] }> {
	let pages = 0;
	let booksReceived = 0;
	for (let attempt = 0; attempt < 2; attempt++) {
		const books: Book[] = [];
		const cursors = new Set<string>();
		let version: string | undefined;
		let cursor = "";
		do {
			if (pages >= MAX_CATALOG_PAGES) {
				throw new Error("Catalog synchronization exceeded the limit of 500 page requests.");
			}
			pages++;
			const response = await request("/api/v1/books" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""));
			if (response.status === 409) break;
			if (response.status !== 200) throw new Error("Catalog request failed (HTTP " + response.status + ").");
			const data = response.json;
			if (Array.isArray(data?.books) && data.books.length > MAX_CATALOG_BOOKS - booksReceived) {
				throw new Error("Catalog synchronization exceeded the limit of 50,000 books.");
			}
			if (!data || typeof data.version !== "string" || typeof data.nextCursor !== "string"
				|| (version !== undefined && version !== data.version) || !validBooks(data.books, origin)
				|| cursors.has(data.nextCursor)) {
				throw new Error("The server returned an incompatible catalog.");
			}
			version = data.version;
			booksReceived += data.books.length;
			for (const book of data.books) books.push(book);
			cursor = data.nextCursor;
			cursors.add(cursor);
			if (!cursor && version !== undefined && validBooks(books, origin)) return { version, books };
		} while (cursor);
	}
	throw new Error("Could not fetch a consistent catalog version.");
}

async function checkPDF(url: string): Promise<void> {
	const response = await requestServer(new URL(url).origin, url, "HEAD", undefined, REMOTE_REQUEST_TIMEOUT_MS,
		"PDF availability check timed out after 15 seconds. Obsidian does not cancel this request; retry after it finishes.");
	if (response.status === 404) throw new Error("Book not found on the server.");
	if (response.status === 415) throw new Error("The file is incompatible with the PDF reader.");
	if (response.status === 401 || response.status === 403) throw new Error("PDF access is unavailable on this network.");
	if (response.status !== 200) throw new Error("PDF unavailable (HTTP " + response.status + ").");
	if (!Object.entries(response.headers).some(([name, value]) =>
		name.toLowerCase() === "content-type" && value.toLowerCase().startsWith("application/pdf"))) {
		throw new Error("The server did not return a compatible PDF.");
	}
}

export class RemoteLibraryProvider implements LibraryProvider<{ version: string; books: Book[] }> {
	// Refresh and connection checks create one provider per synchronization.
	private readonly deadline = performance.now() + CATALOG_TIMEOUT_MS;

	constructor(private origin: string) {}

	private readonly requestCatalog: CatalogRequest = async (path, method, headers) => {
		const remaining = this.deadline - performance.now();
		const timeoutError = new Error("Catalog synchronization timed out after 60 seconds. Try refreshing the library again.");
		if (remaining <= 0) throw timeoutError;
		const response = await requestServer(this.origin, path, method, headers, Math.min(REMOTE_REQUEST_TIMEOUT_MS, remaining),
			remaining <= REMOTE_REQUEST_TIMEOUT_MS ? timeoutError.message : REMOTE_REQUEST_TIMEOUT_MESSAGE);
		if (performance.now() >= this.deadline) throw timeoutError;
		return response;
	};

	ownsReference(id: string, url: string): boolean {
		return url === this.origin + "/api/v1/books/" + id + "/file";
	}

	checkVersion() {
		return checkServer(this.requestCatalog);
	}

	readCatalog() {
		return fetchCatalog(this.origin, this.requestCatalog);
	}

	async deleteMissingBook(id: string, version: string): Promise<void> {
		const response = await this.requestCatalog("/api/v1/books/" + encodeURIComponent(id), "DELETE", { "If-Match": version });
		if (response.status === 409) throw new Error("The catalog changed. Refresh and try again.");
		if (response.status === 404) throw new Error("This missing book is no longer in the catalog.");
		if (response.status !== 200) throw new Error("Could not remove the missing book (HTTP " + response.status + ").");
	}

	checkPDF(url: string): Promise<void> {
		return checkPDF(url);
	}
}

