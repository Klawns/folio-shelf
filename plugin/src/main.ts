import { Notice, Platform, Plugin, PluginSettingTab, TFile, WorkspaceLeaf } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import { DataMigration, UseExistingLibrary, completeMigration, pendingMigration, planMigration, saveMigration } from "./migration";
import { Book, LEGACY_ROOT, Progress, endpoint, idPattern, progressHeads, studyFolder } from "./model";
import type { LocalLibraryProvider } from "./local";
import { RemoteLibraryProvider } from "./remote";
import { LibraryStorage, Personal } from "./storage";
import { BookDetailsView, DETAILS_VIEW, LibraryView, VIEW, renderLibrarySettings } from "./view";
import { PDFPlusAdapter } from "./pdf-plus";
import { PageSample, capturePage } from "./progress-capture";
import { pausedDuration, reconcileMissingBooks } from "./missing";

const LOCAL_FOLDER_KEY = "obsidian-library-local-folder";
const LOCAL_SCAN_INTERVAL_MS = 30_000;
const VIEWER_PAGE_SAVE_INTERVAL_MS = 1_000;
const REMOTE_REFRESH_INTERVAL_MS = 60_000;
const LOCAL_REFRESH_INTERVAL_MS = 30_000;
const RELOAD_DEBOUNCE_MS = 150;
const REFERENCE_YIELD_INTERVAL = 20;

interface LocalCatalogSnapshot {
	books: Book[];
	lastSuccessfulScan: number;
	pausedAt?: number;
}

export default class LibraryPlugin extends Plugin {
	storage!: LibraryStorage;
	origin = "";
	localFolder = "";
	studyRoot = "";
	studyTemplate = "";
	appearance = { layout: "grid" as "grid" | "list", coverSize: 150, showProgress: true };
	lastRefresh?: Date;
	addedAt: Record<string, number> = {};
	private trackAdditions = false;
	private settingsWrite = Promise.resolve();
	private migrating = false;
	private layoutReady = false;
	dataMigration?: DataMigration;
	books: Book[] = [];
	connected = false;
	error = "";
	busy = false;
	private deviceId = "";
	private stopped = false;
	private refreshTask?: Promise<void>;
	private changingSource = false;
	private catalogIdentity?: { origin: string; version: string };
	private readonly supersededVersions = new Map<string, Set<string>>();
	private snapshotTask?: Promise<void>;
	private snapshotSaved = false;
	private reloadTimer?: number;
	private snapshotDirty = false;
	private referencesDirty = false;
	private generatingReferences = false;
	private regenerateAgain = false;
	private pageSample?: PageSample;
	private savingViewerPage = false;
	private readonly pdfPlus = new PDFPlusAdapter();

	async onload(): Promise<void> {
		const settings = await this.loadData();
		this.dataMigration = pendingMigration(this.app);
		const root = this.dataMigration?.from
			?? (typeof settings?.dataRoot === "string" ? studyFolder(settings.dataRoot) : undefined);
		this.storage = new LibraryStorage(this.app, root, this.dataMigration?.legacy ?? settings?.legacyDataLayout);
		this.studyRoot = this.storage.notesPath.slice(0, -1);
		const added: unknown = this.app.loadLocalStorage("obsidian-library-first-seen");
		if (added && typeof added === "object") {
			for (const [id, date] of Object.entries(added)) {
				if (idPattern.test(id) && typeof date === "number" && Number.isFinite(date)) this.addedAt[id] = date;
			}
		}
		this.trackAdditions = true;
		if (settings?.appearance?.layout === "list") this.appearance.layout = "list";
		const coverSize = settings?.appearance?.coverSize;
		if (typeof coverSize === "number" && coverSize >= 110 && coverSize <= 220) this.appearance.coverSize = coverSize;
		if (typeof settings?.appearance?.showProgress === "boolean") this.appearance.showProgress = settings.appearance.showProgress;
		if (typeof settings?.studyRoot === "string") {
			const legacyStudyRoot = LEGACY_ROOT + "/Notas";
			this.studyRoot = settings.studyRoot === legacyStudyRoot && this.storage.notesPath !== legacyStudyRoot + "/"
				? this.storage.notesPath.slice(0, -1) : settings.studyRoot;
		}
		if (typeof settings?.studyTemplate === "string") this.studyTemplate = settings.studyTemplate;
		if (typeof settings?.origin === "string") {
			try { this.origin = endpoint(settings.origin); } catch { this.origin = ""; }
		}
		const key = "obsidian-library-device-id";
		const stored: unknown = this.app.loadLocalStorage(key);
		this.deviceId = typeof stored === "string" && idPattern.test(stored) ? stored : crypto.randomUUID();
		this.app.saveLocalStorage(key, this.deviceId);
		const localFolder: unknown = this.app.loadLocalStorage(LOCAL_FOLDER_KEY);
		if (Platform.isDesktopApp && typeof localFolder === "string") this.localFolder = localFolder;
		if (this.dataMigration) {
			await this.run(() => this.changeDataFolder(this.dataMigration!.to, async () => true));
		}
		this.registerView(VIEW, leaf => new LibraryView(leaf, this));
		this.registerView(DETAILS_VIEW, leaf => new BookDetailsView(leaf));
		this.addRibbonIcon("library", "Open library", () => void this.run(() => this.openLibrary()));
		this.addCommand({ id: "open-library", name: "Open library", callback: () => void this.run(() => this.openLibrary()) });
		this.addCommand({ id: "open-book-note", name: "Open notes for the current book", checkCallback: checking => {
			const book = this.activeBook();
			if (!book) return false;
			if (!checking) void this.run(() => this.openNote(book));
			return true;
		} });
		this.addCommand({ id: "confirm-page", name: "Confirm page for the current book", checkCallback: checking => {
			const book = this.activeBook();
			if (!book) return false;
			if (!checking) void this.run(async () => {
				const leaf = await this.libraryLeaf();
				if (leaf.view instanceof LibraryView) {
					await leaf.view.render();
					leaf.view.showBookProgress(book);
				}
			});
			return true;
		} });
		this.addSettingTab(new LibrarySettings(this));
		this.app.workspace.onLayoutReady(() => {
			if (this.stopped) return;
			this.layoutReady = true;
			this.registerInterval(window.setInterval(() => void this.run(() => this.saveViewerPage()), VIEWER_PAGE_SAVE_INTERVAL_MS));
			this.registerInterval(window.setInterval(() => this.refreshOpenLibrary(true), LOCAL_REFRESH_INTERVAL_MS));
			this.registerInterval(window.setInterval(() => this.refreshOpenLibrary(false), REMOTE_REFRESH_INTERVAL_MS));
			const update = (path: string) => {
				if (this.dataMigration || this.migrating || !path.startsWith(this.storage.statePath + "/")) return;
				this.snapshotDirty ||= path === this.storage.snapshotPath;
				this.referencesDirty ||= path.startsWith(this.storage.personalPath) || this.storage.isDeletionMarker(path);
				window.clearTimeout(this.reloadTimer);
				this.reloadTimer = window.setTimeout(() => {
					if (this.migrating || this.dataMigration) return;
					const referencesDirty = this.referencesDirty;
					this.referencesDirty = false;
					void this.run(async () => {
						await this.flushSnapshot();
						try {
							if (referencesDirty) await this.storage.reconcileHiddenReferences(this.books);
						} finally {
							if (referencesDirty) void this.regenerateReferences();
							this.redraw();
						}
					});
				}, RELOAD_DEBOUNCE_MS);
			};
			this.registerEvent(this.app.metadataCache.on("changed", file => update(file.path)));
			this.registerEvent(this.app.metadataCache.on("resolve", file => {
				if (!file.path.startsWith(this.storage.statePath + "/")) this.redrawDetails();
			}));
			this.registerEvent(this.app.vault.on("create", file => {
				if (this.storage.isDeletionMarker(file.path)) update(file.path);
			}));
			this.registerEvent(this.app.vault.on("delete", file => {
				update(file.path);
				if (file.path.endsWith(".md")) this.redrawDetails();
			}));
			this.registerEvent(this.app.vault.on("rename", (file, previous) => {
				update(previous);
				update(file.path);
				if (file.path.endsWith(".md")) this.redrawDetails();
			}));
			void this.run(async () => {
				this.snapshotDirty = true;
				await this.flushSnapshot();
				this.redraw();
				await this.refresh();
			});
		});
	}

	onunload(): void {
		this.stopped = true;
		window.clearTimeout(this.reloadTimer);
	}

	async run(action: () => Promise<unknown>): Promise<void> {
		try {
			await action();
		} catch (error) {
			if (!this.stopped) new Notice(error instanceof Error ? error.message : "Could not complete the operation.");
		}
	}

	private async loadSnapshot(): Promise<void> {
		if (this.localFolder || this.dataMigration) return;
		try {
			const state = await this.storage.snapshot();
			if (this.stopped || this.localFolder || this.migrating || this.dataMigration) return;
			if (this.busy || this.changingSource) {
				this.snapshotDirty = true;
				return;
			}
			if (!state || (this.origin && state.origin !== this.origin)) {
				this.snapshotSaved = false;
				return;
			}
			if (!this.hasCatalog(state.origin, state.version) && (this.connected
				|| this.supersededVersions.get(state.origin)?.has(state.version))) {
				this.snapshotSaved = false;
				return;
			}
			const changed = !this.hasCatalog(state.origin, state.version);
			this.applyCatalog(state.origin, state);
			this.snapshotSaved = true;
			await this.run(() => this.storage.reconcileHiddenReferences(state.books));
			if (changed) void this.regenerateReferences();
		} catch {
			if (!this.stopped) this.error = "Could not read the synced catalog.";
		}
	}

	private flushSnapshot(): Promise<void> {
		if (this.snapshotTask) return this.snapshotTask;
		if (!this.snapshotDirty || this.busy || this.changingSource || this.migrating || this.dataMigration) return Promise.resolve();
		this.snapshotDirty = false;
		this.snapshotTask = this.loadSnapshot().finally(() => { this.snapshotTask = undefined; });
		return this.snapshotTask.then(() => this.flushSnapshot());
	}

	private hasCatalog(origin: string, version: string): boolean {
		return this.catalogIdentity?.origin === origin && this.catalogIdentity.version === version;
	}

	private setBooks(books: Book[]): void {
		this.books = books;
		if (!this.trackAdditions) return;
		const newBooks = books.filter(book => this.addedAt[book.id] === undefined);
		if (!newBooks.length) return;
		const now = Date.now();
		for (const book of newBooks) this.addedAt[book.id] = now;
		this.app.saveLocalStorage("obsidian-library-first-seen", this.addedAt);
	}

	private applyCatalog(origin: string, state: { version: string; books: Book[] }): void {
		if (this.hasCatalog(origin, state.version)) return;
		this.catalogIdentity = { origin, version: state.version };
		this.snapshotSaved = false;
		this.setBooks(state.books);
	}

	private async regenerateReferences(): Promise<void> {
		if (this.stopped || this.migrating || this.dataMigration) return;
		if (this.generatingReferences) {
			this.regenerateAgain = true;
			return;
		}
		this.generatingReferences = true;
		try {
			let source: Book[];
			let failed: boolean;
			do {
				this.regenerateAgain = false;
				source = this.books;
				failed = false;
				if (!source.length || this.localFolder) break;
				const personals = this.storage.personals();
				const hidden = this.storage.deletedBookIds();
				for (const [index, book] of source.entries()) {
					if (this.stopped || this.migrating || this.dataMigration || source !== this.books) break;
					if (book.source === "local" || book.availability === "missing" || hidden.has(book.id)) continue;
					try {
						await this.storage.ensureReference(book);
						const linked = this.storage.folderReference(personals.get(book.id));
						if (linked && source === this.books) await this.storage.ensureReference(book, linked);
					} catch { failed = true; }
					if (index % REFERENCE_YIELD_INTERVAL === 0) await new Promise(resolve => window.setTimeout(resolve, 0));
				}
			} while (!this.stopped && !this.migrating && !this.dataMigration
				&& (this.regenerateAgain || source !== this.books));
			if (failed && !this.stopped) new Notice("Some PDF references need attention. Open the book to see the error.");
		} finally {
			this.generatingReferences = false;
		}
	}

	private async localProvider(folder: string) {
		if (!Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
		const { LocalLibraryProvider } = await import("./local");
		return new LocalLibraryProvider(folder, this.deviceId, canonical =>
			this.app.loadLocalStorage(this.localIdentitiesKey(canonical)));
	}

	private localIdentitiesKey(folder: string): string {
		return "obsidian-library-local-identities:" + folder;
	}

	private localCatalogKey(folder: string): string {
		return "obsidian-library-local-catalog:" + folder;
	}

	private localCatalogSnapshot(folder: string): LocalCatalogSnapshot | undefined {
		const value: unknown = this.app.loadLocalStorage(this.localCatalogKey(folder));
		if (!value || typeof value !== "object") return;
		const snapshot = value as Partial<LocalCatalogSnapshot>;
		if (!Array.isArray(snapshot.books) || !Number.isFinite(snapshot.lastSuccessfulScan)) return;
		return { books: snapshot.books as Book[], lastSuccessfulScan: snapshot.lastSuccessfulScan!,
			pausedAt: Number.isFinite(snapshot.pausedAt) ? snapshot.pausedAt : undefined };
	}

	private pauseLocalCatalog(folder: string): void {
		const previous = this.localCatalogSnapshot(folder);
		if (!previous || previous.pausedAt !== undefined) return;
		this.app.saveLocalStorage(this.localCatalogKey(folder), { ...previous, pausedAt: Date.now() });
	}

	private async publishLocalCatalog(provider: LocalLibraryProvider, state: Awaited<ReturnType<LocalLibraryProvider["readCatalog"]>>) {
		const now = Date.now();
		const previous = this.localCatalogSnapshot(state.folder);
		const pausedFor = pausedDuration(previous?.lastSuccessfulScan, previous?.pausedAt, now, LOCAL_SCAN_INTERVAL_MS);
		const books = reconcileMissingBooks(state.books, previous?.books ?? [], now, pausedFor);
		this.app.saveLocalStorage(this.localCatalogKey(state.folder), { books, lastSuccessfulScan: now });
		const key = this.localIdentitiesKey(state.folder);
		if (JSON.stringify(this.app.loadLocalStorage(key)) !== JSON.stringify(state.identities)) {
			this.app.saveLocalStorage(key, state.identities);
		}
		this.setBooks(books);
		await this.reconcileReferences(books, (id, url) => provider.ownsReference(state.folder, id, url));
		try {
			await this.storage.retargetLocalReferences(books, id => provider.previousURLs(id));
		} catch {
			this.error = "Could not update some moved PDF references. Refresh the library to retry.";
		}
		this.connected = true;
		this.lastRefresh = new Date();
	}

	private refreshOpenLibrary(local: boolean): void {
		if (Boolean(this.localFolder) !== local) return;
		if (this.app.workspace.getLeavesOfType(VIEW).some(leaf =>
			leaf.view instanceof LibraryView && leaf.view.isOpen)) this.libraryViewOpened();
	}

	libraryViewOpened(): void {
		if (this.layoutReady) void this.run(() => this.refresh());
	}

	private async reconcileReferences(books: Book[], ownsReference: (id: string, url: string) => boolean | Promise<boolean>): Promise<void> {
		if (this.stopped || this.migrating || this.dataMigration) return;
		try {
			await this.storage.reconcileReferences(books, ownsReference);
		} catch (error) {
			this.error = error instanceof Error ? error.message : "Could not clean up PDF references.";
		}
	}

	refresh(): Promise<void> {
		if (this.stopped || this.migrating || this.dataMigration || this.changingSource || (!this.localFolder && !this.origin)) return Promise.resolve();
		const folder = this.localFolder;
		return this.refreshTask ??= (folder ? this.refreshLocal(folder) : this.refreshCatalog(this.origin)).finally(async () => {
			try { await this.flushSnapshot(); }
			finally { this.refreshTask = undefined; this.redraw(); }
		});
	}

	private async refreshLocal(folder: string): Promise<void> {
		this.busy = true;
		this.error = "";
		this.redraw();
		try {
			const provider = await this.localProvider(folder);
			const state = await provider.readCatalog();
			if (this.stopped) return;
			await this.publishLocalCatalog(provider, state);
		} catch (error) {
			this.pauseLocalCatalog(folder);
			this.connected = false;
			this.error = error instanceof Error ? error.message : "Could not scan the PDF folder.";
		} finally {
			this.busy = false;
			this.redraw();
		}
	}

	async useLocalFolder(value: string): Promise<void> {
		if (!Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
		if (this.migrating || this.dataMigration || this.changingSource) throw new Error("Finish the current library change first.");
		this.changingSource = true;
		try {
			await this.refreshTask;
			const provider = await this.localProvider(value);
			const state = await provider.readCatalog();
			if (this.stopped) return;
			this.app.saveLocalStorage(LOCAL_FOLDER_KEY, state.folder);
			this.localFolder = state.folder;
			this.catalogIdentity = undefined;
			this.snapshotSaved = false;
			this.error = "";
			await this.publishLocalCatalog(provider, state);
		} finally {
			this.changingSource = false;
			await this.flushSnapshot();
			this.redraw();
		}
	}

	private async readRemoteCatalog(origin: string, provider: RemoteLibraryProvider) {
		const version = await provider.checkVersion();
		return version && !this.localFolder && this.hasCatalog(origin, version)
			? { version, books: this.books }
			: provider.readCatalog();
	}

	private async publishRemoteCatalog(origin: string, state: { version: string; books: Book[] }, provider: RemoteLibraryProvider) {
		const previousBooks = this.books;
		const previous = this.catalogIdentity;
		if (previous?.origin === origin && previous.version !== state.version) {
			const versions = this.supersededVersions.get(origin) ?? new Set<string>();
			versions.add(previous.version);
			this.supersededVersions.set(origin, versions);
		}
		this.supersededVersions.get(origin)?.delete(state.version);
		const changed = !this.hasCatalog(origin, state.version);
		if (changed) await this.restoreReplacedBooks(previousBooks, state.books);
		this.applyCatalog(origin, state);
		this.connected = true;
		this.lastRefresh = new Date();
		await this.reconcileReferences(state.books, (id, url) => provider.ownsReference(id, url));
		if (changed) void this.regenerateReferences();
	}

	private async restoreReplacedBooks(previousBooks: Book[], nextBooks: Book[]): Promise<void> {
		if (!previousBooks.length || !nextBooks.length) return;
		const hidden = this.storage.deletedBookIds();
		if (!hidden.size) return;
		const nextById = new Map(nextBooks.map(book => [book.id, book]));
		const replaced = previousBooks.flatMap(previous => {
			const next = nextById.get(previous.id);
			if (!next || previous.source !== undefined || !hidden.has(previous.id) || !previous.etag) return [];
			return next.source === undefined && next.availability === "available"
				&& (previous.availability === "missing" || (next.etag && next.etag !== previous.etag)) ? [previous] : [];
		});
		await Promise.all(replaced.map(book => this.storage.restoreDeletedBook(book.id)));
	}

	private async refreshCatalog(origin: string): Promise<void> {
		this.busy = true;
		this.error = "";
		this.redraw();
		try {
			const provider = new RemoteLibraryProvider(origin);
			const state = await this.readRemoteCatalog(origin, provider);
			if (this.stopped || this.origin !== origin) return;
			await this.publishRemoteCatalog(origin, state, provider);
			if (this.snapshotSaved || this.migrating || this.dataMigration) return;
			try {
				await this.storage.saveSnapshot({ schema: 1, origin, ...state });
				this.snapshotSaved = true;
			} catch {
				this.error = "Catalog refreshed. Could not save the offline snapshot.";
			}
		} catch (error) {
			if (this.stopped || this.origin !== origin) return;
			this.connected = false;
			this.error = error instanceof Error ? error.message : "Check your connection to the library server.";
		} finally {
			this.busy = false;
			this.redraw();
		}
	}

	async connect(value: string): Promise<void> {
		const origin = endpoint(value);
		if (this.migrating || this.dataMigration || this.changingSource) throw new Error("Finish the current library change first.");
		this.changingSource = true;
		try {
			await this.refreshTask;
			const provider = new RemoteLibraryProvider(origin);
			const state = await this.readRemoteCatalog(origin, provider);
			if (this.stopped) return;
			await this.saveSettings(origin);
			if (Platform.isDesktopApp) this.app.saveLocalStorage(LOCAL_FOLDER_KEY, "");
			this.localFolder = "";
			this.error = "";
			await this.publishRemoteCatalog(origin, state, provider);
			if (!this.snapshotSaved) {
				try {
					await this.storage.saveSnapshot({ schema: 1, origin, ...state });
					this.snapshotSaved = true;
				} catch {
					this.error = "Connected. Could not save the offline catalog.";
				}
			}
		} finally {
			this.changingSource = false;
			await this.flushSnapshot();
			this.redraw();
		}
	}

	redraw(): void {
		if (this.stopped) return;
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
			const view = leaf.view;
			if (view instanceof LibraryView) void this.run(() => view.render());
		}
	}

	private redrawDetails(): void {
		if (!this.app.workspace.getLeavesOfType(DETAILS_VIEW).length) return;
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
			if (leaf.view instanceof LibraryView) leaf.view.refreshDetails();
		}
	}

	private activeBook(): Book | undefined {
		const path = this.app.workspace.getActiveFile()?.path;
		if (!path?.endsWith(".pdf")) return;
		const personals = this.storage.personals();
		return this.books.find(book => this.storage.referencePath(book.id) === path
			|| this.storage.folderReference(personals.get(book.id)) === path);
	}

	private async saveViewerPage(): Promise<void> {
		if (this.migrating || this.dataMigration) return;
		const path = this.app.workspace.getActiveFile()?.path;
		if (!path?.endsWith(".pdf")) return;
		const observation = this.pdfPlus.observe(path);
		if (!observation) return;
		const book = this.activeBook();
		if (!book || (book.pageCount && observation.page > book.pageCount)) return;
		const heads = progressHeads(this.storage.progress().get(book.id) ?? []);
		const decision = capturePage(this.pageSample, { ...observation, bookId: book.id }, heads, Date.now());
		this.pageSample = decision.sample;
		if (!decision.save || this.savingViewerPage) return;
		this.savingViewerPage = true;
		try {
			await this.record(book, observation.page, false, heads);
			decision.sample.handled = true;
		} finally {
			this.savingViewerPage = false;
		}
	}

	private async libraryLeaf(): Promise<WorkspaceLeaf> {
		const leaves = this.app.workspace.getLeavesOfType(VIEW);
		let leaf = leaves.find(candidate => candidate.view instanceof LibraryView
			&& candidate.view.containerEl.parentElement !== null);
		if (!leaf) {
			leaf = this.app.workspace.getLeaf("tab");
			await leaf.setViewState({ type: VIEW, active: true });
			const view = leaf.view;
			if (!(view instanceof LibraryView)) throw new Error("Obsidian could not create the Library tab.");
			await view.mountLibrary();
			for (const previous of leaves) {
				if (previous !== leaf) previous.detach();
			}
		}
		return leaf;
	}

	async openLibrary(): Promise<void> {
		const leaf = await this.libraryLeaf();
		await this.app.workspace.revealLeaf(leaf);
		if (leaf.view instanceof LibraryView) await leaf.view.mountLibrary();
		this.libraryViewOpened();
	}

	pdfPlusStatus(): "enabled" | "disabled" | "unknown" {
		const app = this.app as typeof this.app & { plugins?: { enabledPlugins?: Set<string> } };
		const enabled = app.plugins?.enabledPlugins;
		if (!enabled || typeof enabled.has !== "function") return "unknown";
		return enabled.has("pdf-plus") ? "enabled" : "disabled";
	}

	async openBook(book: Book, page = 1, side = false): Promise<void> {
		await this.openPDF(book, page, side);
	}

	private async openPDF(book: Book, page: number, side = false): Promise<WorkspaceLeaf> {
		if (this.pdfPlusStatus() === "disabled") throw new Error("Enable PDF++ to open external references.");
		if (book.availability === "missing") throw new Error("Book not found on the server.");
		if (book.source === "local" && !Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
		book = this.currentAvailableBook(book);
		const linked = this.storage.folderReference(this.storage.personals().get(book.id));
		if (book.source === "local") {
			await (await this.localProvider(this.localFolder)).checkPDF(book.readUrl);
			book = this.currentAvailableBook(book);
		}
		const available = (book.source === "local" ? Promise.resolve() : new RemoteLibraryProvider(this.origin).checkPDF(book.readUrl)).catch(error => {
			throw new Error("Could not load the PDF. " + (error instanceof Error ? error.message : "Check your connection to the library server."));
		});
		const [file] = await Promise.all([this.storage.ensureReference(book, linked), available]);
		this.currentAvailableBook(book);
		const leaf = this.app.workspace.getLeaf(side ? "split" : "tab");
		if (page > 1) {
			try {
				await leaf.openFile(file, { active: true, eState: { subpath: "#page=" + page } });
			} catch {
				await leaf.openFile(file, { active: true });
			}
			new Notice("Saved page: " + page);
		} else {
			await leaf.openFile(file, { active: true });
		}
		return leaf;
	}

	async openNote(book: Book): Promise<void> {
		const note = await this.storage.note(book, this.studyRoot);
		await this.app.workspace.getLeaf("tab").openFile(note);
	}

	private currentAvailableBook(book: Book): Book {
		const current = this.books.find(candidate => candidate.id === book.id && candidate.source === book.source
			&& candidate.readUrl === book.readUrl && candidate.availability === "available");
		if (!current) throw new Error("This book is no longer available in the library.");
		return current;
	}

	async copyLink(book: Book): Promise<void> {
		await this.storage.ensureReference(this.currentAvailableBook(book));
		this.currentAvailableBook(book);
		await navigator.clipboard.writeText("[[" + this.storage.referencePath(book.id) + "]]");
		new Notice("Reference copied.");
	}

	async record(book: Book, page: number, completed: boolean, heads: Progress[]): Promise<void> {
		if (!Number.isSafeInteger(page) || page < 1 || (book.pageCount && page > book.pageCount)) {
			throw new Error("Enter a valid page number.");
		}
		await this.storage.saveProgress({
			id: crypto.randomUUID(), bookId: book.id, page, completed,
			updatedAt: new Date().toISOString(), deviceId: this.deviceId, parents: heads.map(head => head.id),
		});
	}

	async personalize(book: Book, values: Personal): Promise<void> {
		await this.storage.savePersonal(book, values);
	}

	async linkFolder(book: Book, path: string): Promise<void> {
		await this.storage.linkFolder(book, path);
		new Notice("Folder linked to the book.");
	}

	async deleteFromLibrary(book: Book): Promise<void> {
		try {
			await this.storage.deleteFromLibrary(book);
		} finally {
			this.redraw();
		}
	}

	async removeMissingBook(book: Book): Promise<void> {
		if (book.availability !== "missing") throw new Error("Only missing books can be removed permanently.");
		if (this.localFolder) {
			const snapshot = this.localCatalogSnapshot(this.localFolder);
			if (snapshot) this.app.saveLocalStorage(this.localCatalogKey(this.localFolder), {
				...snapshot, books: snapshot.books.filter(entry => entry.id !== book.id),
			});
			await this.storage.deleteFromLibrary(book);
			this.setBooks(this.books.filter(entry => entry.id !== book.id));
			this.redraw();
			return;
		}
		if (!this.origin) throw new Error("Connect to the remote library before removing this book.");
		const origin = this.origin;
		const provider = new RemoteLibraryProvider(origin);
		const state = await provider.readCatalog();
		const current = state.books.find(entry => entry.id === book.id);
		if (!current || current.availability !== "missing") throw new Error("This book is no longer marked as missing.");
		await provider.deleteMissingBook(book.id, state.version);
		await this.storage.deleteFromLibrary(book);
		this.catalogIdentity = undefined;
		await this.refreshCatalog(origin);
	}

	async createStudyNote(book: Book, title: string): Promise<TFile> {
		const ficha = await this.storage.note(book, this.studyRoot);
		return this.storage.createStudyNote(book, ficha, title, this.studyTemplate);
	}

	async openStudyNote(note: TFile, book?: Book, page = 1): Promise<void> {
		let pdfLeaf: WorkspaceLeaf | undefined;
		if (!Platform.isMobile && book?.availability === "available") {
			try {
				pdfLeaf = await this.openPDF(book, page);
			} catch (error) {
				new Notice(error instanceof Error ? error.message : "Could not open the PDF alongside the note.");
			}
		}
		const noteLeaf = pdfLeaf ? this.app.workspace.createLeafBySplit(pdfLeaf, "vertical") : this.app.workspace.getLeaf("tab");
		await noteLeaf.openFile(note, { active: true });
	}

	async changeDataFolder(
		input: string,
		confirm: (from: string, to: string, existing?: UseExistingLibrary) => Promise<boolean>,
	): Promise<boolean> {
		if (this.migrating || this.changingSource) throw new Error("Finish the current library change first.");
		this.migrating = true;
		let committed = false;
		try {
			await this.storage.pauseWrites();
			if (!this.dataMigration) {
				await this.refreshTask;
				const migration = await planMigration(this.storage, this.app, input);
				if (!migration) return true;
				if ("storage" in migration) {
					const { root: to, legacy } = migration.storage;
					const from = this.storage.root;
					if (!await confirm(from, to, { sourceHasData: migration.sourceHasData })) return false;
					const latest = await planMigration(this.storage, this.app, to);
					if (!latest || !("storage" in latest) || latest.storage.legacy !== legacy
						|| latest.sourceHasData !== migration.sourceHasData) {
						throw new Error("Library data changed while the confirmation was open. Try again.");
					}
					await this.persistSettings(undefined, latest.storage);
					this.storage = latest.storage;
					if (!this.localFolder) {
						this.books = [];
						this.catalogIdentity = undefined;
						this.snapshotSaved = false;
					}
					committed = true;
					return true;
				}
				if (Object.values(migration.moves).some(move => move.phase !== "absent")
					&& !await confirm(migration.from, migration.to)) return false;
				saveMigration(this.app, migration);
				this.dataMigration = migration;
			}
			const migration = this.dataMigration;
			const destination = await completeMigration(this.app, this.storage, migration,
				value => this.persistSettings(undefined, value));
			this.storage = destination;
			this.dataMigration = undefined;
			committed = true;
			return true;
		} finally {
			this.migrating = false;
			if (!this.dataMigration) this.storage.resumeWrites();
			if (committed && this.layoutReady && !this.stopped) {
				this.redraw();
				void this.run(async () => {
					await this.loadSnapshot();
					void this.regenerateReferences();
					if (!this.books.length || (!this.localFolder && !this.snapshotSaved)) await this.refresh();
				});
			}
		}
	}

	saveSettings(origin?: string): Promise<void> {
		if (this.dataMigration) return Promise.reject(new Error("Finish the data folder migration before saving settings."));
		return this.persistSettings(origin, this.storage);
	}

	private persistSettings(origin: string | undefined, storage: LibraryStorage): Promise<void> {
		const write = this.settingsWrite.then(async () => {
			await this.saveData({
				origin: origin ?? this.origin, studyRoot: this.studyRoot,
				studyTemplate: this.studyTemplate, appearance: this.appearance,
				dataRoot: storage.root, legacyDataLayout: storage.legacy,
			});
			if (origin !== undefined) this.origin = origin;
		});
		this.settingsWrite = write.catch(() => {});
		return write;
	}
}

class LibrarySettings extends PluginSettingTab {
	constructor(private library: LibraryPlugin) { super(library.app, library); }

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [{
			type: "group",
			heading: "Folio Shelf",
			items: [{
				name: "Library settings",
				desc: "Manage your library source, data storage, study notes and appearance.",
				aliases: [
					"Storage location", "PDF folder", "Server address", "Library data folder",
					"Notes folder", "Note template", "Default view", "Cover size",
					"Show reading progress",
				],
				render: setting => {
					setting.settingEl.empty();
					renderLibrarySettings(setting.settingEl, this.library);
				},
			}],
		}];
	}
}


