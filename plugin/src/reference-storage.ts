import { App, TFile, TFolder } from "obsidian";
import { Book, bookFileName, idPattern, referencePath, studyFolder } from "./model";
import type { Personal } from "./storage";

type EnsureFolder = (path: string) => Promise<void>;
type RunWrite = <T>(action: () => Promise<T>) => Promise<T>;

export class ReferenceStorage {
	private readonly pending = new Map<string, Promise<TFile>>();
	private cleanup = Promise.resolve();

	constructor(
		private readonly app: App,
		private readonly root: string,
		private readonly deletedPath: string,
		private readonly ensureFolder: EnsureFolder,
		private readonly personals: () => Map<string, Personal>,
		private readonly folderReferenceFor: (values: Personal | undefined) => string | undefined,
		private readonly runWrite: RunWrite,
	) {}

	referencePath(bookId: string): string {
		return referencePath(bookId, this.root);
	}

	delete(book: Book): Promise<void> {
		return this.runWrite(() => this.removeReferences(
			id => id === book.id && this.isHidden(id),
			(_, url) => url === book.readUrl,
		));
	}

	reconcile(books: Book[], ownsReference: (id: string, url: string) => boolean | Promise<boolean>): Promise<void> {
		const catalogIds = new Set(books.map(book => book.id));
		return this.runWrite(() => this.removeReferences(
			id => this.isHidden(id) || !catalogIds.has(id), ownsReference,
		));
	}

	reconcileHidden(books: Book[]): Promise<void> {
		const urls = new Map(books.map(book => [book.id, book.readUrl]));
		return this.runWrite(() => this.removeReferences(
			id => urls.has(id) && this.isHidden(id),
			(id, url) => urls.get(id) === url,
		));
	}

	ensure(book: Book, path = this.referencePath(book.id)): Promise<TFile> {
		return this.runWrite(() => this.ensureInternal(book, path));
	}

	retargetLocal(books: Book[], previousURLs: (id: string) => readonly string[]): Promise<void> {
		return this.runWrite(async () => {
			const personalValues = this.personals();
			let failed = false;
			for (const book of books) {
				const previous = previousURLs(book.id);
				if (book.source !== "local" || !previous.length || !this.canReference(book)) continue;
				const paths = [this.referencePath(book.id), this.folderReferenceFor(personalValues.get(book.id))];
				for (const path of paths) {
					if (!path) continue;
					try {
						await this.pending.get(path);
						const file = this.app.vault.getAbstractFileByPath(path);
						if (!(file instanceof TFile) || file.stat.size > 300) continue;
						await this.ensureInternal(book, path, previous, file);
					} catch { failed = true; }
				}
			}
			if (failed) throw new Error("Could not update some moved PDF references.");
		});
	}

	ensureInternal(book: Book, path = this.referencePath(book.id), previous: readonly string[] = [], existing?: TFile): Promise<TFile> {
		if (!this.canReference(book)) {
			return Promise.reject(new Error("This book is no longer available in the library."));
		}
		const pending = this.pending.get(path);
		if (pending) return pending;
		const task = this.write(book, path, previous, existing).finally(() => this.pending.delete(path));
		this.pending.set(path, task);
		return task;
	}

	folderReference(values: Personal | undefined): string | undefined {
		const { folder, fileName } = values ?? {};
		if (!folder || !fileName || bookFileName(fileName) !== fileName) return;
		try { return studyFolder(folder, this.root) + (values?.organized ? "/Files/" : "/") + fileName + ".pdf"; } catch { return; }
	}

	private isHidden(id: string): boolean {
		return this.app.vault.getAbstractFileByPath(this.deletedPath + id + ".md") instanceof TFile;
	}

	canReference(book: Book): boolean {
		return !this.isHidden(book.id) && book.availability !== "missing";
	}

	private removeReferences(
		shouldRemove: (id: string) => boolean,
		matches: (id: string, url: string) => boolean | Promise<boolean>,
	): Promise<void> {
		const cleanup = this.cleanup.then(async () => {
			const pending = [...this.pending].filter(([path]) => {
				const id = path.slice(path.lastIndexOf("/") + 1, -4);
				return idPattern.test(id) && path === this.referencePath(id) && shouldRemove(id);
			});
			await Promise.allSettled(pending.map(([, task]) => task));
			const folder = this.app.vault.getAbstractFileByPath(this.root + "/_refs");
			if (!(folder instanceof TFolder)) return;
			let failed = false;
			for (const file of [...folder.children]) {
				if (!(file instanceof TFile) || !idPattern.test(file.basename)
					|| file.path !== this.referencePath(file.basename) || !shouldRemove(file.basename)) continue;
				try {
					await this.pending.get(file.path)?.catch(() => undefined);
					if (this.app.vault.getAbstractFileByPath(file.path) !== file || file.stat.size > 300) continue;
					const modified = file.stat.mtime;
					const url = new TextDecoder().decode(await this.app.vault.readBinary(file));
					if (await matches(file.basename, url) && shouldRemove(file.basename) && file.stat.mtime === modified
						&& file.path === this.referencePath(file.basename) && this.app.vault.getAbstractFileByPath(file.path) === file) {
						await this.app.fileManager.trashFile(file);
					}
				} catch { failed = true; }
			}
			if (failed) throw new Error("Could not clean up some PDF references. Refresh the library to retry.");
		});
		this.cleanup = cleanup.catch(() => undefined);
		return cleanup;
	}

	private async write(book: Book, path: string, previous: readonly string[], existing?: TFile): Promise<TFile> {
		const contents = new TextEncoder().encode(book.readUrl);
		if (book.source === "local" && (!book.readUrl.startsWith("file:///") || contents.length > 300)) {
			throw new Error("PDF++ cannot open this file path. Use a shorter path on a local or mapped drive.");
		}
		await this.ensureFolder(path.slice(0, path.lastIndexOf("/")));
		let file = this.app.vault.getAbstractFileByPath(path);
		if (existing && existing !== file) return existing;
		if (!file) {
			try { return await this.app.vault.createBinary(path, contents.buffer); }
			catch (error) {
				file = this.app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile)) throw error;
			}
		}
		if (!(file instanceof TFile) || file.stat.size > 300) throw new Error("Another file occupies the reference path.");
		const modified = file.stat.mtime;
		const old = new TextDecoder().decode(await this.app.vault.readBinary(file));
		if (existing) {
			if (old !== book.readUrl && previous.includes(old) && this.canReference(book)
				&& file.stat.mtime === modified && this.app.vault.getAbstractFileByPath(path) === file) {
				await this.app.vault.modifyBinary(file, contents.buffer);
			}
			return file;
		}
		if (old !== book.readUrl) {
			let oldOrigin: string;
			try { oldOrigin = new URL(old).origin; } catch { throw new Error("The existing file is not a library reference."); }
			if (old !== oldOrigin + "/api/v1/books/" + book.id + "/file" || !old.startsWith("https://")) {
				throw new Error("The existing file is not a library reference.");
			}
			await this.app.vault.modifyBinary(file, contents.buffer);
		}
		return file;
	}
}

