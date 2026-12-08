import { Platform } from "obsidian";
import type { LibraryProvider } from "./provider";
import type { Book } from "./model";

interface Entry {
	name: string;
	isDirectory(): boolean;
	isFile(): boolean;
}

interface FileInfo {
	dev: number;
	ino: number;
	size: number;
	mtime: Date;
	isFile(): boolean;
}

declare function require(name: "node:fs/promises"): {
	readdir(path: string, options: { withFileTypes: true }): Promise<Entry[]>;
	readFile(path: string, encoding: "utf8"): Promise<string>;
	realpath(path: string): Promise<string>;
	stat(path: string): Promise<FileInfo>;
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

async function scanLocalFolder(input: string, deviceId: string): Promise<{ folder: string; books: Book[] }> {
	if (!Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
	const fs = require("node:fs/promises");
	const path = require("node:path");
	const { pathToFileURL } = require("node:url");
	const requested = input.trim();
	if (!path.isAbsolute(requested)) throw new Error("Enter the full path to your PDF folder.");
	const books: Book[] = [];
	let folder: string;
	try {
		folder = await fs.realpath(requested);
		const before = await fs.stat(folder);
		const pending = [{ directory: folder, categories: [] as string[] }];
		while (pending.length) {
			const { directory, categories } = pending.pop()!;
			const entries = await fs.readdir(directory, { withFileTypes: true });
			for (const entry of entries) {
				const absolute = path.join(directory, entry.name);
				if (entry.isDirectory()) {
					pending.push({ directory: absolute, categories: [...categories, entry.name] });
				} else if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
					const info = await fs.stat(absolute);
					if (info.size <= 300 && /^(?:https?:\/\/|file:\/\/\/)/.test(await fs.readFile(absolute, "utf8"))) continue;
					const fileUrl = pathToFileURL(absolute).href;
					// PDF++ strips file:/// and passes the remaining path to Obsidian's file protocol.
					const readUrl = absolute.startsWith("\\\\")
						? "file://///" + absolute.slice(2).split("\\").map(encodeURIComponent).join("/")
						: fileUrl;
					const id = await localBookId(deviceId, fileUrl);
					books.push({
						source: "local", id, title: entry.name.slice(0, -4), category: categories.join(" / ") || "Uncategorized",
						sizeBytes: info.size, format: "pdf", readUrl, availability: "available",
						etag: info.size + "-" + info.mtime.getTime(), lastModified: info.mtime.toISOString(),
					});
				}
			}
		}
		const after = await fs.stat(requested);
		if (before.dev !== after.dev || before.ino !== after.ino) throw new Error("The PDF folder changed during the scan.");
	} catch {
		throw new Error("Could not scan this folder. Check that the folder and its PDFs are accessible.");
	}
	books.sort((a, b) => a.readUrl.localeCompare(b.readUrl));
	return { folder, books };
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
		if ((await stat(path)).isFile()) return;
	} catch {
		// The file may have moved since the last scan.
	}
	throw new Error("Could not find this PDF. Check the folder and refresh the library.");
}

export class LocalLibraryProvider implements LibraryProvider<{ folder: string; books: Book[] }> {
	constructor(private folder: string, private deviceId: string) {}

	async readCatalog() {
		return scanLocalFolder(this.folder, this.deviceId);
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
			&& !path.isAbsolute(relative) && id === await localBookId(this.deviceId, pathToFileURL(absolute).href);
	}

	async checkPDF(url: string): Promise<void> {
		await checkLocalPDF(url);
	}
}
