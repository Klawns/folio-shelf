import { App, parseYaml, TFile, TFolder } from "obsidian";
import {
	Book, LEGACY_ROOT, MAX_REFERENCE_BYTES, Progress, ROOT, endpoint,
	bookFileName, idPattern, referencePath, studyFolder, validBooks, validProgress,
} from "./model";
import { StudyNoteOperations } from "./study-notes";

interface Snapshot {
	schema: 1;
	origin: string;
	version: string;
	books: Book[];
}

export interface Personal {
	customTitle?: string;
	customCategory?: string;
	folder?: string;
	fileName?: string;
	organized?: boolean;
	coverPage?: number;
	favorite?: boolean;
}

export class LibraryStorage {
	private recordWrites = new Map<string, Promise<TFile>>();
	private pendingNotes = new Map<string, Promise<TFile>>();
	private pendingRefs = new Map<string, Promise<TFile>>();
	private referenceCleanup = Promise.resolve();

	readonly statePath: string;
	readonly snapshotPath: string;
	readonly personalPath: string;
	readonly notesPath: string;
	readonly root: string;
	readonly legacy: boolean;
	private paused = false;
	private writes = new Set<Promise<unknown>>();
	private readonly progressPath: string;
	private readonly deletedPath: string;
	private readonly studyNoteOperations: StudyNoteOperations;

	constructor(private app: App, root?: string, legacyLayout?: boolean) {
		const legacy = legacyLayout ?? (root ? root === LEGACY_ROOT : ["_state", "_refs", "Notas"].some(folder =>
			app.vault.getAbstractFileByPath(LEGACY_ROOT + "/" + folder) instanceof TFolder));
		this.legacy = legacy;
		this.root = root ?? (legacy ? LEGACY_ROOT : ROOT);
		this.statePath = this.root + "/_state";
		this.snapshotPath = this.statePath + (legacy ? "/catalogo.md" : "/catalog.md");
		this.personalPath = this.statePath + (legacy ? "/livros/" : "/books/");
		this.progressPath = this.statePath + (legacy ? "/progresso/" : "/progress/");
		this.deletedPath = this.statePath + "/deleted/";
		const legacyNotesPath = LEGACY_ROOT + "/Notas/";
		const hasLegacyNotes = app.vault.getAbstractFileByPath(legacyNotesPath.slice(0, -1)) instanceof TFolder;
		this.notesPath = root === LEGACY_ROOT || (legacy && hasLegacyNotes)
			? legacyNotesPath : this.root + "/Notes/";
		this.studyNoteOperations = new StudyNoteOperations({
			app,
			ensureFolder: path => this.ensureFolder(path),
			findBookRecord: book => this.findNote(book),
			pdfLink: book => this.pdfLink(book),
			write: action => this.write(action),
		});
	}

	async pauseWrites(): Promise<void> {
		this.paused = true;
		await Promise.allSettled(this.writes);
	}

	resumeWrites(): void { this.paused = false; }

	private write<T>(action: () => Promise<T>): Promise<T> {
		if (this.paused) return Promise.reject(new Error("Library data migration is pending. Open Data storage in settings."));
		const task = action().finally(() => this.writes.delete(task));
		this.writes.add(task);
		return task;
	}

	referencePath(bookId: string): string {
		return referencePath(bookId, this.root);
	}

	isDeletionMarker(path: string): boolean {
		return path.startsWith(this.deletedPath) && path.endsWith(".md")
			&& idPattern.test(path.slice(this.deletedPath.length, -3));
	}

	private isHidden(id: string): boolean {
		return this.app.vault.getAbstractFileByPath(this.deletedPath + id + ".md") instanceof TFile;
	}

	private markdownFilesIn(path: string): TFile[] {
		const root = this.app.vault.getAbstractFileByPath(path);
		if (!(root instanceof TFolder)) return [];
		const files: TFile[] = [];
		const pending = [root];
		while (pending.length) {
			for (const child of pending.pop()!.children) {
				if (child instanceof TFolder) pending.push(child);
				else if (child instanceof TFile && child.extension === "md") files.push(child);
			}
		}
		return files;
	}

	deletedBookIds(): Set<string> {
		return new Set(this.markdownFilesIn(this.deletedPath.slice(0, -1))
			.filter(file => file.path === this.deletedPath + file.basename + ".md" && idPattern.test(file.basename))
			.map(file => file.basename));
	}

	deleteFromLibrary(book: Book): Promise<void> {
		return this.write(() => this.deleteFromLibraryInternal(book));
	}

	restoreDeletedBook(bookId: string): Promise<void> {
		return this.write(async () => {
			if (!idPattern.test(bookId)) throw new Error("Invalid book ID.");
			const marker = this.app.vault.getAbstractFileByPath(this.deletedPath + bookId + ".md");
			if (marker instanceof TFile) await this.app.fileManager.trashFile(marker);
		});
	}

	private async deleteFromLibraryInternal(book: Book): Promise<void> {
		if (!idPattern.test(book.id)) throw new Error("Invalid book ID.");
		await this.ensureFolder(this.deletedPath.slice(0, -1));
		const path = this.deletedPath + book.id + ".md";
		if (!this.isHidden(book.id)) {
			try {
				await this.app.vault.create(path, "---\nbookId: " + book.id + "\n---\n");
			} catch (error) {
				if (!this.isHidden(book.id)) throw error;
			}
		}
		await this.removeReferences(id => id === book.id && this.isHidden(id), (_, url) => url === book.readUrl);
	}

	reconcileReferences(books: Book[], ownsReference: (id: string, url: string) => boolean | Promise<boolean>): Promise<void> {
		const catalogIds = new Set(books.map(book => book.id));
		return this.write(() => this.removeReferences(id => this.isHidden(id) || !catalogIds.has(id), ownsReference));
	}

	reconcileHiddenReferences(books: Book[]): Promise<void> {
		const urls = new Map(books.map(book => [book.id, book.readUrl]));
		return this.write(() => this.removeReferences(id => urls.has(id) && this.isHidden(id), (id, url) => urls.get(id) === url));
	}

	private removeReferences(
		shouldRemove: (id: string) => boolean,
		matches: (id: string, url: string) => boolean | Promise<boolean>,
	): Promise<void> {
		const cleanup = this.referenceCleanup.then(async () => {
			const pending = [...this.pendingRefs].filter(([path]) => {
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
					await this.pendingRefs.get(file.path)?.catch(() => undefined);
				if (this.app.vault.getAbstractFileByPath(file.path) !== file || file.stat.size > MAX_REFERENCE_BYTES) continue;
					const modified = file.stat.mtime;
					const url = new TextDecoder().decode(await this.app.vault.readBinary(file));
					if (await matches(file.basename, url) && shouldRemove(file.basename) && file.stat.mtime === modified
						&& file.path === this.referencePath(file.basename) && this.app.vault.getAbstractFileByPath(file.path) === file) {
						await this.app.fileManager.trashFile(file);
					}
				} catch {
					failed = true;
				}
			}
			if (failed) throw new Error("Could not clean up some PDF references. Refresh the library to retry.");
		});
		this.referenceCleanup = cleanup.catch(() => undefined);
		return cleanup;
	}

	async ensureFolder(path: string): Promise<void> {
		if (!path || this.app.vault.getAbstractFileByPath(path) instanceof TFolder) return;
		await this.ensureFolder(path.slice(0, Math.max(0, path.lastIndexOf("/"))));
		try {
			await this.app.vault.createFolder(path);
		} catch (error) {
			if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFolder)) throw error;
		}
	}

	private async metadata(path: string): Promise<Record<string, unknown> | undefined> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;
		const contents = await this.app.vault.read(file);
		const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(contents);
		if (match) return parseYaml(match[1]) as Record<string, unknown>;
	}

	async snapshot(): Promise<Snapshot | undefined> {
		const state = await this.metadata(this.snapshotPath);
		if (state?.schema !== 1 || typeof state.origin !== "string" || typeof state.version !== "string"
			|| typeof state.catalog !== "string") return;
		const origin = endpoint(state.origin);
		const books: unknown = JSON.parse(state.catalog);
		if (validBooks(books, origin)) return { schema: 1, origin, version: state.version, books };
	}

	async hasRecognizedState(): Promise<boolean> {
		// Catalog contents may be invalid while synchronization is still in progress.
		const snapshot = await this.snapshot().catch(() => undefined);
		return !!snapshot || this.progress().size > 0
			|| [...this.personals().keys()].some(id => idPattern.test(id));
	}

	saveSnapshot(state: Snapshot): Promise<void> {
		return this.write(() => this.saveSnapshotInternal(state));
	}

	private async saveSnapshotInternal(state: Snapshot): Promise<void> {
		const contents = "---\nschema: 1\norigin: " + JSON.stringify(state.origin)
			+ "\nversion: " + JSON.stringify(state.version) + "\ncatalog: "
			+ JSON.stringify(JSON.stringify(state.books)) + "\n---\n";
		await this.ensureFolder(this.snapshotPath.slice(0, this.snapshotPath.lastIndexOf("/")));
		const existing = this.app.vault.getAbstractFileByPath(this.snapshotPath);
		if (existing instanceof TFile) {
			await this.app.vault.process(existing, current => current === contents ? current : contents);
		} else {
			try {
				await this.app.vault.create(this.snapshotPath, contents);
			} catch (error) {
				const synced = this.app.vault.getAbstractFileByPath(this.snapshotPath);
				if (!(synced instanceof TFile)) throw error;
			}
		}
	}

	personals(): Map<string, Personal> {
		const result = new Map<string, Personal>();
		for (const file of this.markdownFilesIn(this.personalPath.slice(0, -1))) {
			if (!file.path.startsWith(this.personalPath)) continue;
			const data = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (data?.bookId !== file.basename) continue;
			result.set(file.basename, {
				customTitle: typeof data.customTitle === "string" ? data.customTitle : undefined,
				customCategory: typeof data.customCategory === "string" ? data.customCategory : undefined,
				folder: typeof data.folder === "string" ? data.folder : undefined,
				fileName: typeof data.fileName === "string" ? data.fileName : undefined,
				organized: data.organized === true,
				favorite: data.favorite === true,
				coverPage: Number.isSafeInteger(data.coverPage) && data.coverPage > 1 ? data.coverPage : undefined,
			});
		}
		return result;
	}

	savePersonal(book: Book, values: Personal): Promise<void> {
		return this.write(() => this.savePersonalInternal(book, values));
	}

	private async savePersonalInternal(book: Book, values: Personal): Promise<void> {
		await this.ensureFolder(this.personalPath.slice(0, -1));
		const path = this.personalPath + book.id + ".md";
		let file = this.app.vault.getAbstractFileByPath(path);
		if (!file) {
			try {
				file = await this.app.vault.create(path, "---\nbookId: " + book.id + "\n---\n");
			} catch (error) {
				file = this.app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile)) throw error;
			}
		}
		if (!(file instanceof TFile)) throw new Error("The metadata path is occupied.");
		await this.app.fileManager.processFrontMatter(file, data => {
			data.bookId = book.id;
			for (const [key, value] of Object.entries(values)) data[key] = value || null;
		});
	}

	progress(): Map<string, Progress[]> {
		const result = new Map<string, Progress[]>();
		for (const file of this.markdownFilesIn(this.progressPath.slice(0, -1))) {
			if (!file.path.startsWith(this.progressPath)) continue;
			const data = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (!validProgress(data) || file.path !== this.progressPath + data.bookId + "/" + data.id + ".md") continue;
			const entries = result.get(data.bookId) ?? [];
			entries.push(data);
			result.set(data.bookId, entries);
		}
		return result;
	}

	saveProgress(entry: Progress): Promise<void> {
		return this.write(() => this.saveProgressInternal(entry));
	}

	private async saveProgressInternal(entry: Progress): Promise<void> {
		const folder = this.progressPath + entry.bookId;
		await this.ensureFolder(folder);
		const fields = Object.entries({ schema: 1, ...entry });
		await this.app.vault.create(folder + "/" + entry.id + ".md",
			"---\n" + fields.map(([key, value]) => key + ": " + JSON.stringify(value)).join("\n") + "\n---\n");
	}

	ensureReference(book: Book, path = this.referencePath(book.id)): Promise<TFile> {
		return this.write(() => this.ensureReferenceInternal(book, path));
	}

	retargetLocalReferences(books: Book[], previousURLs: (id: string) => readonly string[]): Promise<void> {
		return this.write(async () => {
			const personals = this.personals();
			let failed = false;
			for (const book of books) {
				const previous = previousURLs(book.id);
				if (book.source !== "local" || !previous.length || !this.canReference(book)) continue;
				const paths = [this.referencePath(book.id), this.folderReference(personals.get(book.id))];
				for (const path of paths) {
					if (!path) continue;
					try {
						await this.pendingRefs.get(path);
						const file = this.app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile) || file.stat.size > MAX_REFERENCE_BYTES) continue;
						await this.ensureReferenceInternal(book, path, previous, file);
					} catch { failed = true; }
				}
			}
			if (failed) throw new Error("Could not update some moved PDF references.");
		});
	}

	private canReference(book: Book): boolean {
		return !this.isHidden(book.id) && book.availability !== "missing";
	}

	private ensureReferenceInternal(book: Book, path = this.referencePath(book.id), previous: readonly string[] = [], existing?: TFile): Promise<TFile> {
		if (!this.canReference(book)) {
			return Promise.reject(new Error("This book is no longer available in the library."));
		}
		const pending = this.pendingRefs.get(path);
		if (pending) return pending;
		const task = this.writeReference(book, path, previous, existing).finally(() => this.pendingRefs.delete(path));
		this.pendingRefs.set(path, task);
		return task;
	}

	private async writeReference(book: Book, path: string, previous: readonly string[], existing?: TFile): Promise<TFile> {
		const contents = new TextEncoder().encode(book.readUrl);
		if (book.source === "local" && (!book.readUrl.startsWith("file:///") || contents.length > MAX_REFERENCE_BYTES)) {
			throw new Error("PDF++ cannot open this file path. Use a shorter path on a local or mapped drive.");
		}
		await this.ensureFolder(path.slice(0, path.lastIndexOf("/")));
		let file = this.app.vault.getAbstractFileByPath(path);
		if (existing && existing !== file) return existing;
		if (!file) {
			try {
				return await this.app.vault.createBinary(path, contents.buffer);
			} catch (error) {
				file = this.app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile)) throw error;
			}
		}
		if (!(file instanceof TFile) || file.stat.size > MAX_REFERENCE_BYTES) {
			throw new Error("Another file occupies the reference path.");
		}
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
			try {
				oldOrigin = new URL(old).origin;
			} catch {
				throw new Error("The existing file is not a library reference.");
			}
			if (old !== oldOrigin + "/api/v1/books/" + book.id + "/file" || !old.startsWith("https://")) {
				throw new Error("The existing file is not a library reference.");
			}
			await this.app.vault.modifyBinary(file, contents.buffer);
		}
		return file;
	}

	note(book: Book, root: string): Promise<TFile> {
		return this.write(() => this.noteInternal(book, root));
	}

	private noteInternal(book: Book, root: string): Promise<TFile> {
		const pending = this.pendingNotes.get(book.id);
		if (pending) return pending;
		const task = this.writeBookRecord(book.id, () => this.findOrCreateNote(book, root)).finally(() => this.pendingNotes.delete(book.id));
		this.pendingNotes.set(book.id, task);
		return task;
	}

	studyNotes(book: Book): TFile[] {
		return this.studyNoteOperations.list(book);
	}

	private findNote(book: Book): TFile | undefined {
		const files = this.app.vault.getMarkdownFiles().filter(file => !file.path.startsWith(this.statePath + "/"));
		return files.find(file => {
			const data = this.app.metadataCache.getFileCache(file)?.frontmatter;
			return this.isBookRecord(data, book, file.path)
				|| (data?.bookId === book.id && data?.refPath === this.referencePath(book.id));
		}) ?? files.find(file => file.path.startsWith(this.notesPath) && file.basename.endsWith("-" + book.id));
	}

	private isBookRecord(data: Record<string, unknown> | undefined, book: Book, source: string): boolean {
		if ((typeof data?.Title !== "string" && typeof data?.Livro !== "string") || typeof data?.PDF !== "string") return false;
		const target = /^\[\[([^#|\]]+)/.exec(data.PDF)?.[1];
		const reference = this.referencePath(book.id);
		return target === reference || (!!target && this.app.metadataCache.getFirstLinkpathDest?.(target, source)?.path === reference);
	}

	private pdfLink(book: Book): string {
		return "[[" + this.referencePath(book.id) + "|Open book]]";
	}

	folderReference(values: Personal | undefined): string | undefined {
		const { folder, fileName } = values ?? {};
		if (!folder || !fileName || bookFileName(fileName) !== fileName) return;
		try { return studyFolder(folder, this.root) + (values?.organized ? "/Files/" : "/") + fileName + ".pdf"; } catch { return; }
	}

	private writeBookRecord(id: string, action: () => Promise<TFile>): Promise<TFile> {
		const previous = this.recordWrites.get(id);
		const task = (previous ? previous.catch(() => undefined).then(action) : action()).finally(() => {
			if (this.recordWrites.get(id) === task) this.recordWrites.delete(id);
		});
		this.recordWrites.set(id, task);
		return task;
	}

	linkFolder(book: Book, input: string): Promise<TFile> {
		return this.write(() => this.writeBookRecord(book.id, () => this.linkFolderInternal(book, input)));
	}

	private async linkFolderInternal(book: Book, input: string): Promise<TFile> {
		const folder = studyFolder(input, this.root);
		if (this.canReference(book)) await this.ensureReferenceInternal(book);
		const values = this.personals().get(book.id);
		let fileName = values?.fileName ?? bookFileName(values?.customTitle ?? book.title);
		const previousReference = this.folderReference(values);
		const files = folder + "/Files";
		const notes = folder + "/Notes";
		const existing = this.findNote(book)
			?? await this.recordInFolder(book, notes, fileName)
			?? await this.movedRecordInFolder(book, notes)
			?? (values?.organized ? await this.recordInFolder(book, values.folder + "/Notes", fileName) : undefined)
			?? (values?.folder ? await this.recordInFolder(book, values.folder, fileName) : undefined);
		await this.ensureFolder(folder);
		const occupied = this.app.vault.getAbstractFileByPath(files + "/" + fileName + ".pdf");
		const alreadyLinked = occupied instanceof TFile && occupied.stat.size <= MAX_REFERENCE_BYTES
			&& new TextDecoder().decode(await this.app.vault.readBinary(occupied)) === book.readUrl;
		if (occupied && !alreadyLinked && this.folderReference(values) !== occupied.path) {
			fileName = bookFileName(fileName.slice(0, 72) + " (" + book.id.slice(0, 8) + ")");
		}
		const targetReference = files + "/" + fileName + ".pdf";
		await this.ensureFolder(notes);
		let noteTarget: string | undefined;
		if (existing && existing.path !== notes + "/" + existing.name) {
			noteTarget = notes + "/" + existing.name;
			if (this.app.vault.getAbstractFileByPath(noteTarget)) {
				noteTarget = notes + "/Book record - " + fileName + " (" + book.id.slice(0, 8) + ").md";
			}
			if (this.app.vault.getAbstractFileByPath(noteTarget)) throw new Error("A note with that name already exists in the folder.");
		}
		const old = previousReference ? this.app.vault.getAbstractFileByPath(previousReference) : undefined;
		if (values?.folder === folder && !values.organized && old instanceof TFile && old.stat.size <= MAX_REFERENCE_BYTES
			&& !this.app.vault.getAbstractFileByPath(targetReference)
			&& new TextDecoder().decode(await this.app.vault.readBinary(old)) === book.readUrl) {
			await this.ensureFolder(files);
			await this.app.fileManager.renameFile(old, targetReference);
		}
		if (this.canReference(book)) await this.ensureReferenceInternal(book, targetReference);
		if (existing && noteTarget) await this.app.fileManager.renameFile(existing, noteTarget);
		const note = existing ?? await this.createNote(book, notes, fileName);
		await this.savePersonalInternal(book, { folder, fileName, organized: true });
		return note;
	}

	private async noteAt(path: string, book: Book): Promise<TFile | undefined> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;
		const data = await this.metadata(path);
		if (this.isBookRecord(data, book, path) || (data?.bookId === book.id && data?.refPath === this.referencePath(book.id))) return file;
	}

	private async movedRecordInFolder(book: Book, folder: string): Promise<TFile | undefined> {
		const directory = this.app.vault.getAbstractFileByPath(folder);
		if (!(directory instanceof TFolder)) return;
		let found: TFile | undefined;
		for (const file of directory.children) {
			if (!(file instanceof TFile) || !file.path.endsWith(".md")) continue;
			const record = await this.noteAt(file.path, book);
			if (!record) continue;
			if (found) throw new Error("More than one book record was found in the destination folder.");
			found = record;
		}
		return found;
	}

	private async recordInFolder(book: Book, folder: string, fileName: string): Promise<TFile | undefined> {
		const prefix = folder + "/Book record - " + fileName;
		const suffix = " (" + book.id.slice(0, 8) + ").md";
		return await this.noteAt(prefix + ".md", book)
			?? await this.noteAt(prefix + suffix, book)
			?? await this.noteAt(folder + "/" + fileName + ".md", book)
			?? await this.noteAt(folder + "/" + fileName + " - Book record" + suffix, book);
	}

	private async findOrCreateNote(book: Book, root: string): Promise<TFile> {
		if (this.canReference(book)) await this.ensureReferenceInternal(book);
		const existing = this.findNote(book);
		const values = this.personals().get(book.id);
		const linked = this.folderReference(values);
		if (linked && this.canReference(book)) await this.ensureReferenceInternal(book, linked);
		if (existing) return existing;
		if (values?.folder && linked) return this.createNote(book, values.folder + (values.organized ? "/Notes" : ""), values.fileName!);
		const fileName = bookFileName(values?.customTitle ?? book.title);
		const folder = studyFolder(root, this.root) + "/" + fileName + " (" + book.id.slice(0, 8) + ")";
		return this.linkFolderInternal(book, folder);
	}

	private async createNote(book: Book, folder: string, fileName: string): Promise<TFile> {
		await this.ensureFolder(folder);
		const existing = await this.recordInFolder(book, folder, fileName);
		if (existing) return existing;
		const basePath = folder + "/Book record - " + fileName;
		let path = basePath + ".md";
		const link = this.pdfLink(book);
		if (this.app.vault.getAbstractFileByPath(path)) {
			path = basePath + " (" + book.id.slice(0, 8) + ").md";
		}
		const fields = { Title: book.title, Author: book.author ?? null, Category: book.category, Status: "Not started", PDF: link };
		const header = Object.entries(fields).map(([key, value]) => key + ": " + JSON.stringify(value)).join("\n");
		try {
			return await this.app.vault.create(path, "---\n" + header + "\n---\n");
		} catch (error) {
			const synced = await this.noteAt(path, book);
			if (synced) return synced;
			throw error;
		}
	}

	createStudyNote(book: Book, ficha: TFile, title: string, templatePath: string): Promise<TFile> {
		return this.studyNoteOperations.create(book, ficha, title, templatePath);
	}

}

