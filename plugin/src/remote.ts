import { requestUrl } from "obsidian";
import { Book, validBooks } from "./model";

import type { LibraryProvider } from "./provider";

export class CatalogPendingError extends Error {}

const MAX_CATALOG_PAGES = 500;
const MAX_CATALOG_BOOKS = 50_000;
const CATALOG_TIMEOUT_MS = 60_000;

type CatalogRequest = (path: string, method?: string, headers?: Record<string, string>) => ReturnType<typeof requestServer>;

async function requestServer(origin: string, path: string, method = "GET", headers?: Record<string, string>) {
	try {
		return await requestUrl({ url: origin + path, ...(method !== "GET" ? { method } : {}), ...(headers ? { headers } : {}), throw: false });
	} catch {
		throw new Error(`Could not reach the library server. Open ${origin}/health on this device and check access to the private network and whether the device trusts the HTTPS certificate.`);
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
	const response = await requestUrl({ url, method: "HEAD", throw: false });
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
		let timer: number | undefined;
		try {
			const response = await Promise.race([
				requestServer(this.origin, path, method, headers),
				new Promise<never>((_, reject) => {
					timer = window.setTimeout(() => reject(timeoutError), remaining);
				}),
			]);
			if (performance.now() >= this.deadline) throw timeoutError;
			return response;
		} finally {
			window.clearTimeout(timer);
		}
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

