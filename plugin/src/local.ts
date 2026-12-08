import { Platform } from "obsidian";
import type { LibraryProvider } from "./provider";
import { idPattern, type Book } from "./model";

interface Entry {
	name: string;
	isDirectory(): boolean;
	isFile(): boolean;
}

interface FileInfo {
	dev: bigint;
	ino: bigint;
	birthtimeNs: bigint;
	size: bigint;
	mtime: Date;
	isFile(): boolean;
}

declare function require(name: "node:fs/promises"): {
	readdir(path: string, options: { withFileTypes: true }): Promise<Entry[]>;
	readFile(path: string, encoding: "utf8"): Promise<string>;
	realpath(path: string): Promise<string>;
	stat(path: string, options: { bigint: true }): Promise<FileInfo>;
};
declare function require(name: "node:path"): {
	isAbsolute(path: string): boolean;
	join(...parts: string[]): string;
	relative(from: string, to: string): string;
	sep: string;
};
declare function require(name: "node:url"): {
	pathToFileURL(path: string): URL;
	fileURLToPath(url: string): string;
};

async function localBookId(deviceId: string, fileUrl: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceId + "\n" + fileUrl));
	const hex = Array.from(new Uint8Array(digest).slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
	return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

interface LocalIdentity {
	id: string;
	fileKey: string;
	url: string;
	previousUrls: string[];
}

type DiscoveredPDF = { fileKey: string; fileUrl: string; book: Omit<Book, "id"> };

function readIdentities(value: unknown): LocalIdentity[] {
	if (!Array.isArray(value)) return [];
	return value.filter((entry): entry is LocalIdentity => !!entry && typeof entry.id === "string" && idPattern.test(entry.id)
		&& typeof entry.fileKey === "string" && typeof entry.url === "string"
		&& Array.isArray(entry.previousUrls) && entry.previousUrls.every((url: unknown) => typeof url === "string"));
}

async function identifyPDFs(pdfs: DiscoveredPDF[], history: LocalIdentity[], deviceId: string) {
	const records = new Map(history.map(record => [record.id, record]));
	const byPath = new Map(history.map(record => [JSON.stringify([record.url, record.fileKey]), record]));
	const byFile = new Map<string, LocalIdentity[]>();
	const discoveredCounts = new Map<string, number>();
	for (const record of history) {
		const matches = byFile.get(record.fileKey) ?? [];
		matches.push(record);
		byFile.set(record.fileKey, matches);
	}
	for (const { fileKey } of pdfs) discoveredCounts.set(fileKey, (discoveredCounts.get(fileKey) ?? 0) + 1);
	const books: Book[] = [];
	for (const { fileKey, fileUrl, book } of pdfs) {
		const matches = byFile.get(fileKey);
		const moved = fileKey && discoveredCounts.get(fileKey) === 1 && matches?.length === 1 ? matches[0] : undefined;
		const previous = byPath.get(JSON.stringify([book.readUrl, fileKey])) ?? moved;
		let id = previous?.id ?? await localBookId(deviceId, fileUrl);
		if (!previous && records.has(id)) id = await localBookId(deviceId, fileUrl + "\n" + fileKey);
		const previousUrls = previous && previous.url !== book.readUrl
			? [...new Set([...previous.previousUrls, previous.url])]
			: previous?.previousUrls ?? [];
		records.set(id, { id, fileKey, url: book.readUrl, previousUrls });
		books.push({ ...book, id });
	}
	return { books, records };
}

async function scanLocalFolder(input: string) {
	if (!Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
	const fs = require("node:fs/promises");
	const path = require("node:path");
	const { pathToFileURL } = require("node:url");
	const requested = input.trim();
	if (!path.isAbsolute(requested)) throw new Error("Enter the full path to your PDF folder.");
	const pdfs: DiscoveredPDF[] = [];
	let folder: string;
	try {
		folder = await fs.realpath(requested);
		const before = await fs.stat(folder, { bigint: true });
		const pending = [{ directory: folder, categories: [] as string[] }];
		while (pending.length) {
			const { directory, categories } = pending.pop()!;
			const entries = await fs.readdir(directory, { withFileTypes: true });
			for (const entry of entries) {
				const absolute = path.join(directory, entry.name);
				if (entry.isDirectory()) {
					pending.push({ directory: absolute, categories: [...categories, entry.name] });
				} else if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
					const info = await fs.stat(absolute, { bigint: true });
					if (!info.isFile()) throw new Error("A PDF changed during the scan.");
					if (info.size <= 300n && /^(?:https?:\/\/|file:\/\/\/)/.test(await fs.readFile(absolute, "utf8"))) continue;
					const fileUrl = pathToFileURL(absolute).href;
					// PDF++ strips file:/// and passes the remaining path to Obsidian's file protocol.
					const readUrl = absolute.startsWith("\\\\")
						? "file://///" + absolute.slice(2).split("\\").map(encodeURIComponent).join("/")
						: fileUrl;
					const fileKey = info.ino && info.birthtimeNs ? [info.dev, info.ino, info.birthtimeNs].join(":") : "";
					pdfs.push({ fileKey, fileUrl, book: {
						source: "local", title: entry.name.slice(0, -4), category: categories.join(" / ") || "Uncategorized",
						sizeBytes: Number(info.size), format: "pdf", readUrl, availability: "available",
						etag: info.size + "-" + info.mtime.getTime(), lastModified: info.mtime.toISOString(),
					} });
				}
			}
		}
		const after = await fs.stat(requested, { bigint: true });
		if (before.dev !== after.dev || before.ino !== after.ino) throw new Error("The PDF folder changed during the scan.");
	} catch {
		throw new Error("Could not scan this folder. Check that the folder and its PDFs are accessible.");
	}
	pdfs.sort((a, b) => a.book.readUrl.localeCompare(b.book.readUrl));
	return { folder, pdfs };
}

function localPDFPath(url: string): string {
	const { fileURLToPath } = require("node:url");
	if (!url.startsWith("file://///")) return fileURLToPath(url);
	const parts = url.slice(10).split("/").map(decodeURIComponent);
	if (parts.length < 3 || parts.some(part => !part || /[\\/\x00]/.test(part) || part === "." || part === "..")) {
		throw new Error("Invalid UNC file URL.");
	}
	return "\\\\" + parts.join("\\");
}

async function checkLocalPDF(url: string): Promise<void> {
	if (!Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
	const { stat } = require("node:fs/promises");
	try {
		const path = localPDFPath(url);
		if ((await stat(path, { bigint: true })).isFile()) return;
	} catch {
		// The file may have moved since the last scan.
	}
	throw new Error("Could not find this PDF. Check the folder and refresh the library.");
}

export class LocalLibraryProvider implements LibraryProvider<{ folder: string; books: Book[] }> {
	private records = new Map<string, LocalIdentity>();

	constructor(private folder: string, private deviceId: string, private loadIdentities?: (folder: string) => unknown) {}

	async readCatalog() {
		const { folder, pdfs } = await scanLocalFolder(this.folder);
		const history = readIdentities(this.loadIdentities?.(folder));
		const { books, records } = await identifyPDFs(pdfs, history, this.deviceId);
		this.records = records;
		return { folder, books, identities: [...records.values()] };
	}

	previousURLs(id: string): readonly string[] {
		return this.records.get(id)?.previousUrls ?? [];
	}

	async ownsReference(folder: string, id: string, url: string): Promise<boolean> {
		if (!url.startsWith("file:///") || !/\.pdf$/i.test(url)) return false;
		const path = require("node:path");
		const { pathToFileURL } = require("node:url");
		let absolute: string;
		try {
			absolute = localPDFPath(url);
		} catch {
			return false;
		}
		const relative = path.relative(folder, absolute);
		return Boolean(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)
			&& !path.isAbsolute(relative) && (id === await localBookId(this.deviceId, pathToFileURL(absolute).href)
				|| this.records.get(id)?.url === url || this.previousURLs(id).includes(url));
	}

	async checkPDF(url: string): Promise<void> {
		await checkLocalPDF(url);
	}
}
