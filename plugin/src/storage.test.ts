import { App, TFile, TFolder } from "obsidian";
import { expect, it, vi } from "vitest";
import LibraryPlugin from "./main";
import { pendingMigration } from "./migration";
import { Book, referencePath } from "./model";
import { LibraryStorage } from "./storage";

vi.mock("obsidian", () => ({
	TFolder: class {},
	ItemView: class {},
	Notice: class {},
	Platform: { isMobile: false },
	PluginSettingTab: class {},
	Plugin: class {
		registerView() {}
		addRibbonIcon() {}
		addCommand() {}
		addSettingTab() {}
	},
	parseYaml: (text: string) => Object.fromEntries(text.split("\n").map(line => {
		const [key, ...value] = line.split(": ");
		const raw = value.join(": ");
		try { return [key, JSON.parse(raw)]; } catch { return [key, raw]; }
	})),
	TFile: class {},
}));

function testVault() {
	const files = new Map<string, TFile | TFolder>();
	const content = new Map<TFile, string>();
	const frontmatter = new Map<TFile, Record<string, unknown>>();
	const create = (path: string, text: string): TFile => {
		if (files.has(path)) throw new Error("Occupied");
		const name = path.split("/").pop()!;
		const file = Object.assign(new TFile(), {
			path, name, basename: name.replace(/\.(pdf|md)$/, ""),
			extension: name.slice(name.lastIndexOf(".") + 1).toLowerCase(),
			parent: { path: path.slice(0, path.lastIndexOf("/")), isRoot: () => !path.includes("/") },
			stat: { size: text.length },
		});
		files.set(path, file);
		content.set(file, text);
		return file;
	};
	const local = new Map<string, unknown>();
	const addFolder = (path: string) => {
		const folder = Object.assign(new TFolder(), { path });
		Object.defineProperty(folder, "children", {
			configurable: true,
			get: () => [...files.values()].filter(child => child.path?.slice(0, child.path.lastIndexOf("/")) === folder.path),
		});
		files.set(path, folder);
		return folder;
	};
	const app = {
		loadLocalStorage: (key: string) => local.get(key),
		saveLocalStorage: (key: string, value: unknown) => local.set(key, structuredClone(value)),
		workspace: { onLayoutReady: () => {} },
		vault: {
			getAbstractFileByPath: (path: string) => files.get(path),
			getMarkdownFiles: () => [...files.values()].filter(file => file instanceof TFile && file.path.endsWith(".md")),
			adapter: { exists: async (path: string) => [...files.keys()].some(key => key.toLowerCase() === path.toLowerCase()) },
			createFolder: async (path: string) => { addFolder(path); },
			read: async (file: TFile) => content.get(file),
			process: async (file: TFile, update: (text: string) => string) => {
				const updated = update(content.get(file)!);
				content.set(file, updated);
				return updated;
			},
			create: async (path: string, text: string) => create(path, text),
			createBinary: async (path: string, data: ArrayBuffer) => create(path, new TextDecoder().decode(data)),
			modifyBinary: async (file: TFile, data: ArrayBuffer) => { content.set(file, new TextDecoder().decode(data)); },
			readBinary: async (file: TFile) => new TextEncoder().encode(content.get(file)).buffer,
		},
		metadataCache: {
			getFileCache: (file: TFile) => ({ frontmatter: frontmatter.get(file) }),
		},
		fileManager: {
			trashFile: async (file: TFile) => { files.delete(file.path); },
			generateMarkdownLink: (file: TFile) => "[[" + file.path + "|Book record]]",
			processFrontMatter: async (file: TFile, modify: (data: Record<string, unknown>) => void) => {
				const data = frontmatter.get(file) ?? {};
				modify(data);
				frontmatter.set(file, data);
			},
			renameFile: async (file: TFile | TFolder, path: string) => {
				const from = file.path;
				for (const [key, entry] of [...files]) {
					if (key !== from && !key.startsWith(from + "/")) continue;
					files.delete(key);
					entry.path = path + key.slice(from.length);
					files.set(entry.path, entry);
				}
			},
		},
	} as unknown as App;
	return { storage: new LibraryStorage(app), app, files, content, frontmatter, create, addFolder };
}

const id = "12345678-1234-1234-1234-123456789abc";
const book: Book = {
	id, title: "Meu livro", category: "Redes", author: "Autor", format: "pdf",
	readUrl: "https://books.example.test/api/v1/books/" + id + "/file",
	availability: "available", sizeBytes: 1234, etag: '"tag"', lastModified: "2026-11-24T00:00:00Z",
};

it.each(["remote", "local"])("persists %s library deletion and allows retry and restoration", async source => {
	const bookToDelete: Book = source === "local" ? { ...book, source: "local", readUrl: "file:///Books/Book.pdf" } : book;
	const { storage, app, create, files } = testVault();
	const note = create("Study/Notes/Chapter.md", "Personal notes");
	const linked = create("Study/Files/Book.pdf", bookToDelete.readUrl);
	const reference = await storage.ensureReference(bookToDelete);
	await Promise.all([storage.deleteFromLibrary(bookToDelete), storage.deleteFromLibrary(bookToDelete)]);
	expect(new LibraryStorage(app).deletedBookIds()).toEqual(new Set([book.id]));
	expect(files.has("Library/_state/deleted/" + book.id + ".md")).toBe(true);
	expect(files.get(note.path)).toBe(note);
	expect(files.get(linked.path)).toBe(linked);
	expect(files.has(reference.path)).toBe(false);
	await expect(storage.ensureReference(bookToDelete)).rejects.toThrow("no longer available");
	files.delete("Library/_state/deleted/" + book.id + ".md");
	expect((await storage.ensureReference(bookToDelete)).path).toBe(reference.path);
});

it("restores a deleted book by removing only its deletion marker", async () => {
	const { storage, create, addFolder, files } = testVault();
	addFolder("Library/_state/deleted");
	const marker = create("Library/_state/deleted/" + book.id + ".md", "---\nbookId: " + book.id + "\n---\n");
	create("Library/_state/deleted/22345678-1234-1234-1234-123456789abc.md", "other");

	await storage.restoreDeletedBook(book.id);

	expect(files.has(marker.path)).toBe(false);
	expect(storage.deletedBookIds()).toEqual(new Set(["22345678-1234-1234-1234-123456789abc"]));
});

it("reads library state only from state folders and reflects vault changes without rescanning the vault", async () => {
	const { storage, app, create, addFolder, files, frontmatter } = testVault();
	const otherId = "22345678-1234-1234-1234-123456789abc";
	const personalsFolder = addFolder("Library/_state/books");
	const progressRoot = addFolder("Library/_state/progress");
	const bookProgressFolder = addFolder("Library/_state/progress/" + id);
	const deletedFolder = addFolder("Library/_state/deleted");
	for (let index = 0; index < 1_000; index++) create("Unrelated/Note " + index + ".md", "Note");
	const personal = create("Library/_state/books/" + id + ".md", "");
	frontmatter.set(personal, { bookId: id, favorite: true });
	const progress = { id, bookId: id, deviceId: id, page: 3, completed: false, updatedAt: "2026-11-24", parents: [] };
	const progressFile = create("Library/_state/progress/" + id + "/" + id + ".md", "");
	frontmatter.set(progressFile, progress);
	const marker = create("Library/_state/deleted/" + id + ".md", "");
	Object.defineProperty(personalsFolder, "children", { configurable: true, writable: true, value: [personal] });
	Object.defineProperty(progressRoot, "children", { configurable: true, writable: true, value: [bookProgressFolder] });
	Object.defineProperty(bookProgressFolder, "children", { configurable: true, writable: true, value: [progressFile] });
	Object.defineProperty(deletedFolder, "children", { configurable: true, writable: true, value: [marker] });
	const fullVaultScan = vi.spyOn(app.vault, "getMarkdownFiles");

	expect(storage.personals().get(id)?.favorite).toBe(true);
	expect(storage.progress().get(id)).toEqual([progress]);
	expect(storage.deletedBookIds()).toEqual(new Set([id]));

	frontmatter.set(personal, { bookId: id, favorite: false });
	frontmatter.set(progressFile, { ...progress, page: 4 });
	const syncedProgress = { ...progress, id: otherId, bookId: otherId, page: 9 };
	const syncedFolder = addFolder("Library/_state/progress/" + otherId);
	const syncedFile = create("Library/_state/progress/" + otherId + "/" + otherId + ".md", "");
	frontmatter.set(syncedFile, syncedProgress);
	Object.defineProperty(syncedFolder, "children", { configurable: true, writable: true, value: [syncedFile] });
	progressRoot.children.push(syncedFolder);
	expect(storage.personals().get(id)?.favorite).toBe(false);
	expect(storage.progress().get(id)?.[0].page).toBe(4);
	expect(storage.progress().get(otherId)).toEqual([syncedProgress]);

	await app.fileManager.renameFile(progressFile, "Library/_state/progress/" + id + "/renamed.md");
	bookProgressFolder.children = [];
	files.delete(marker.path);
	deletedFolder.children = [];
	expect(storage.progress().has(id)).toBe(false);
	expect(storage.deletedBookIds()).toEqual(new Set());
	expect(fullVaultScan).not.toHaveBeenCalled();
});

it("preserves references during missing retention and removes synced hidden references", async () => {
	const { storage, create, files } = testVault();
	const reference = await storage.ensureReference(book);
	const otherId = "22345678-1234-1234-1234-123456789abc";
	const other = create(referencePath(otherId), "https://other.test/api/v1/books/" + otherId + "/file");
	const userFile = create(referencePath("32345678-1234-1234-1234-123456789abc"), "%PDF-1.7");
	const owns = (id: string, url: string) => url === "https://books.example.test/api/v1/books/" + id + "/file";
	await storage.reconcileReferences([book], owns);
	expect(files.has(reference.path)).toBe(true);
	await storage.reconcileReferences([{ ...book, availability: "missing" }], owns);
	expect(files.has(reference.path)).toBe(true);
	expect(files.has(other.path)).toBe(true);
	expect(files.has(userFile.path)).toBe(true);
	await storage.ensureReference(book);
	create("Library/_state/deleted/" + book.id + ".md", "");
	await storage.reconcileHiddenReferences([book]);
	expect(files.has(reference.path)).toBe(false);
});

it("moves a previously created note and preserves the existing PDF and stable reference", async () => {
	const { app, create, content, frontmatter, files } = testVault();
	files.set("Biblioteca/Notas", new TFolder());
	const storage = new LibraryStorage(app);
	const legacyReference = referencePath(book.id, "Biblioteca");
	const original = create("Biblioteca/Notas/Minha ficha.md", "Texto que escrevi.");
	frontmatter.set(original, { bookId: book.id, refPath: legacyReference });
	const occupied = create("Estudos/Redes/Files/Meu livro.pdf", "%PDF-1.7 original");

	await storage.linkFolder(book, "Estudos/Redes");

	expect(content.get(occupied)).toBe("%PDF-1.7 original");
	expect(content.get(files.get("Estudos/Redes/Files/Meu livro (12345678).pdf") as TFile)).toBe(book.readUrl);
	expect(content.get(files.get(legacyReference) as TFile)).toBe(book.readUrl);
	expect(original.path).toBe("Estudos/Redes/Notes/Minha ficha.md");
	expect(content.get(original)).toBe("Texto que escrevi.");
	expect(await storage.note(book, "Biblioteca/Notas")).toBe(original);
});

it("uses the typed filename for a study note and preserves an existing chapter", async () => {
	const { storage, create, content } = testVault();
	const ficha = create("Estudos/Redes/Meu livro.md", "Ficha");
	const note = await storage.createStudyNote(book, ficha, "Capítulo 1.md", "");
	expect(note.path).toBe("Estudos/Redes/Notes/Capítulo 1.md");
	expect(content.get(note)).toContain("# Capítulo 1");
	expect(content.get(note)).toContain("|Book record]]");
	await expect(storage.createStudyNote(book, ficha, "Capítulo 1", "")).rejects.toThrow("A note with that name already exists");
});

it("blocks study-note writes while library migration is pending", async () => {
	const { storage, create } = testVault();
	const ficha = create("Estudos/Redes/Meu livro.md", "Ficha");
	await storage.pauseWrites();

	await expect(storage.createStudyNote(book, ficha, "Capítulo 2", ""))
		.rejects.toThrow("Library data migration is pending");

	storage.resumeWrites();
});

it("creates a prefixed book record with the original title and reopens it", async () => {
	const { storage, files, content, create, frontmatter } = testVault();
	const misplacedState = create("Estudos/" + book.id + ".md", "Estado que foi movido por uma versão anterior.");
	frontmatter.set(misplacedState, { bookId: book.id, folder: "Estudos/Redes", fileName: "Meu livro" });
	const record = await storage.linkFolder(book, "Estudos/Redes");
	expect(record.path).toBe("Estudos/Redes/Notes/Book record - Meu livro.md");
	expect(await storage.note(book, "Estudos")).toBe(record);
	const ficha = content.get(record);
	expect(ficha).toContain('Title: "Meu livro"');
	expect(ficha).toContain("PDF: \"[[" + referencePath(book.id));
	expect(ficha).not.toContain("bookId:");
	expect(ficha?.endsWith("\n---\n")).toBe(true);
	expect(misplacedState.path).toBe("Estudos/" + book.id + ".md");
	expect(content.get(files.get("Estudos/Redes/Files/Meu livro.pdf") as TFile)).toBe(book.readUrl);
});

it("reuses an unprefixed book record before Obsidian indexes it", async () => {
	const { storage, create } = testVault();
	const original = create("Study/Notes/Meu livro.md",
		'---\nTitle: "Meu livro"\nPDF: "[[' + referencePath(book.id) + '|Open book]]"\n---\n');

	expect(await storage.linkFolder(book, "Study")).toBe(original);
	expect(original.path).toBe("Study/Notes/Meu livro.md");
});

function pluginFor(app: App) {
	let settings: unknown;
	return async () => {
		const plugin = new LibraryPlugin(app, {} as never);
		Object.assign(plugin, {
			app,
			loadData: async () => structuredClone(settings),
			saveData: async (value: unknown) => { settings = structuredClone(value); },
		});
		await plugin.onload();
		return plugin;
	};
}

it("applies and reloads a custom data folder in a fresh vault", async () => {
	const { app, files } = testVault();
	const start = pluginFor(app);
	const plugin = await start();
	const confirm = vi.fn();
	expect(await plugin.changeDataFolder("04 Diversos/Biblioteca", confirm)).toBe(true);
	expect(confirm).not.toHaveBeenCalled();
	expect(plugin.studyRoot).toBe("Library/Notes");
	const restarted = await start();
	expect(restarted.storage.root).toBe("04 Diversos/Biblioteca");
	await restarted.storage.ensureReference(book);
	await restarted.storage.deleteFromLibrary(book);
	expect(files.has("04 Diversos/Biblioteca/_state/deleted/" + id + ".md")).toBe(true);
	expect(files.has(referencePath(id, "04 Diversos/Biblioteca"))).toBe(false);
	expect(files.has("Library/_state")).toBe(false);
});

it("does not restore the legacy notes root for a custom data folder", async () => {
	const { app, files } = testVault();
	const start = pluginFor(app);
	const plugin = await start();
	await plugin.changeDataFolder("Custom/Library", vi.fn());
	await plugin.saveData({
		dataRoot: "Custom/Library", legacyDataLayout: true,
		studyRoot: "Biblioteca/Notas", studyTemplate: "", appearance: plugin.appearance,
		origin: "",
	});

	const restarted = await start();
	expect(restarted.storage.root).toBe("Custom/Library");
	expect(restarted.studyRoot).toBe("Custom/Library/Notes");
	await restarted.storage.note(book, restarted.studyRoot);

	expect(files.has("Custom/Library/Notes")).toBe(true);
	expect([...files.keys()].some(path => path === "Biblioteca" || path.startsWith("Biblioteca/"))).toBe(false);
});

it.each([false, true])("adopts a synced library with source data present: %s", async sourceHasData => {
	const { app, files } = testVault();
	const start = pluginFor(app);
	const plugin = await start();
	const root = "04 Diversos/Library";
	const synced = new LibraryStorage(app, root, true);
	const snapshot = { schema: 1 as const, origin: "https://books.example.test", version: "1", books: [book] };
	await synced.saveSnapshot(snapshot);
	if (sourceHasData) await plugin.storage.saveSnapshot({ ...snapshot, version: "2" });
	const sourcePath = plugin.storage.snapshotPath;
	const before = [...files];
	const rename = vi.spyOn(app.fileManager, "renameFile");

	const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
	expect(await plugin.changeDataFolder(root, confirm)).toBe(false);
	expect(plugin.storage.root).toBe("Library");
	expect(await plugin.changeDataFolder(root, confirm)).toBe(true);
	expect(confirm).toHaveBeenLastCalledWith("Library", root, { sourceHasData });
	expect(pendingMigration(app)).toBeUndefined();
	expect(rename).not.toHaveBeenCalled();
	expect([...files]).toEqual(before);
	expect(files.has(sourcePath)).toBe(sourceHasData);

	const reloaded = await start();
	expect(reloaded.storage.root).toBe(root);
	expect(reloaded.storage.legacy).toBe(true);
	expect(await reloaded.storage.snapshot()).toEqual(snapshot);
});

it("waits for recognizable library data before offering to use a synced folder", async () => {
	const { app, addFolder, create } = testVault();
	const plugin = await pluginFor(app)();
	addFolder("Synced/_state");
	create("Synced/_state/catalog.md", "Incomplete download");
	const confirm = vi.fn();

	await expect(plugin.changeDataFolder("Synced", confirm)).rejects.toThrow("Synced/_state");
	expect(confirm).not.toHaveBeenCalled();
	expect(plugin.storage.root).toBe("Library");
});

it("ignores malformed migration journals without touching vault data", async () => {
	const { app, files } = testVault();
	app.saveLocalStorage("obsidian-library-data-migration", {
		from: "Library", to: "New", legacy: false, moves: { _state: { phase: "moving" } },
	});
	const before = [...files];
	expect(pendingMigration(app)).toBeUndefined();
	expect([...files]).toEqual(before);
});

it("migrates legacy data and resumes when Obsidian closes during a rename", async () => {
	const { app, addFolder, files, create, content, frontmatter } = testVault();
	addFolder("Biblioteca");
	addFolder("Biblioteca/_state");
	addFolder("Biblioteca/_state/livros");
	addFolder("Biblioteca/_state/progresso");
	addFolder("Biblioteca/Notas");
	const start = pluginFor(app);
	const plugin = await start();
	const snapshot = create("Biblioteca/_state/catalogo.md", "---\nschema: 1\norigin: \"https://books.example.test\""
		+ "\nversion: \"1\"\ncatalog: " + JSON.stringify(JSON.stringify([book])) + "\n---\n");
	const personal = create("Biblioteca/_state/livros/" + id + ".md", "");
	frontmatter.set(personal, { bookId: id, favorite: true });
	await plugin.storage.deleteFromLibrary(book);
	const progress = { id, bookId: id, deviceId: id, page: 42, completed: false, updatedAt: "2026-11-24", parents: [] };
	await plugin.storage.saveProgress(progress);
	frontmatter.set(files.get("Biblioteca/_state/progresso/" + id + "/" + id + ".md") as TFile, progress);
	// A vault created by an older version can contain both a marker and its reference.
	await plugin.storage.ensureFolder("Biblioteca/_refs");
	const ref = create(referencePath(id, "Biblioteca"), book.readUrl);
	const oldPath = ref.path;
	const record = create("Biblioteca/Notas/Record.md", "---\nbookId: " + id + "\nrefPath: " + oldPath + "\n---\n");
	frontmatter.set(record, { bookId: id, refPath: oldPath });
	const note = create("Study/Notes/Chapter.md", "See [[" + oldPath + "#page=4|Open book]].");
	const currentRecord = create("Study/Notes/Record.md", '---\nTitle: "Book"\nPDF: "[[' + oldPath + '|Open book]]"\n---\n');
	const original = create("Study/Files/Book.pdf", "%PDF-1.7");
	addFolder("Other/_refs");
	await expect(plugin.changeDataFolder("Other", vi.fn())).rejects.toThrow("Other/_refs");
	await expect(plugin.changeDataFolder("Biblioteca/_refs/Inside", vi.fn())).rejects.toThrow("vault-relative");
	const cancel = vi.fn().mockResolvedValue(false);
	expect(await plugin.changeDataFolder("New/Data", cancel)).toBe(false);
	expect(cancel).toHaveBeenCalledWith("Biblioteca", "New/Data");
	expect(pendingMigration(app)).toBeUndefined();

	const rename = app.fileManager.renameFile.bind(app.fileManager);
	vi.spyOn(app.fileManager, "renameFile").mockImplementationOnce(async (file, path) => {
		await rename(file, path);
		throw new Error("Interrupted after rename");
	});
	await expect(plugin.changeDataFolder("New/Data", async () => true)).rejects.toThrow("Interrupted");
	expect(plugin.storage.root).toBe("Biblioteca");
	expect(pendingMigration(app)?.moves._state.phase).toBe("moving");
	await expect(plugin.storage.saveProgress(progress)).rejects.toThrow("migration is pending");

	const collision = addFolder("New/Data/_refs");
	const blocked = await start();
	expect(blocked.storage.root).toBe("Biblioteca");
	expect(files.get("New/Data/_refs")).toBe(collision);
	expect(files.get(oldPath)).toBe(ref);
	files.delete("New/Data/_refs");

	const confirmResume = vi.fn();
	expect(await blocked.changeDataFolder("New/Data", confirmResume)).toBe(true);
	expect(confirmResume).not.toHaveBeenCalled();
	const restarted = await start();
	expect(pendingMigration(app)).toBeUndefined();
	expect(restarted.storage.root).toBe("New/Data");
	expect(restarted.studyRoot).toBe("Biblioteca/Notas");
	expect(restarted.storage.snapshotPath).toBe(snapshot.path);
	expect((await restarted.storage.snapshot())?.books).toEqual([book]);
	expect(restarted.storage.progress().get(id)).toEqual([progress]);
	expect(restarted.storage.personals().get(id)?.favorite).toBe(true);
	expect(restarted.storage.deletedBookIds()).toEqual(new Set([id]));
	expect(ref.path).toBe(referencePath(id, "New/Data"));
	expect(content.get(note)).toBe("See [[" + ref.path + "#page=4|Open book]].");
	expect(content.get(currentRecord)).toContain("PDF: \"[[" + ref.path + "|Open book]]\"");
	expect(frontmatter.get(record)?.refPath).toBe(ref.path);
	expect(await restarted.storage.note(book, restarted.studyRoot)).toBe(record);
	expect(record.path).toBe("Biblioteca/Notas/Record.md");
	expect(original.path).toBe("Study/Files/Book.pdf");
	expect(content.get(original)).toBe("%PDF-1.7");
	expect((await start()).storage.snapshotPath).toBe(snapshot.path);
});

it.each(["remote", "local"])("removes a pending %s managed reference after catalog removal", async source => {
	const { storage, app, files } = testVault();
	const current: Book = source === "local" ? { ...book, source: "local", readUrl: "file:///Books/Book.pdf" } : book;
	const originalCreate = app.vault.createBinary;
	let signalStarted!: () => void;
	let releaseCreation!: () => void;
	const started = new Promise<void>(resolve => { signalStarted = resolve; });
	const release = new Promise<void>(resolve => { releaseCreation = resolve; });
	vi.spyOn(app.vault, "createBinary").mockImplementation(async (path, bytes) => {
		signalStarted();
		await release;
		return originalCreate(path, bytes);
	});
	const creation = storage.ensureReference(current);
	await started;
	const cleanup = storage.reconcileReferences([], (candidate, url) => candidate === id && url === current.readUrl);
	await Promise.resolve();
	releaseCreation();
	await Promise.all([creation, cleanup]);
	expect(files.has(storage.referencePath(id))).toBe(false);
});

it("retargets only references with a proven previous URL and respects hidden books", async () => {
	const { storage, app, files, content } = testVault();
	const local: Book = { ...book, source: "local", readUrl: "file:///Books/Before.pdf" };
	const moved: Book = { ...local, readUrl: "file:///Books/After.pdf" };
	const managed = await storage.ensureReference(local);
	const linkedPath = "Study/Files/Linked.pdf";
	const linked = await storage.ensureReference(local, linkedPath);
	const unrelatedPath = "Study/Files/Other.pdf";
	const unrelated = await storage.ensureReference({ ...local, readUrl: "file:///Books/Other.pdf" }, unrelatedPath);
	const folderReference = vi.spyOn(storage, "folderReference").mockReturnValue(linkedPath);
	await storage.retargetLocalReferences([moved], () => [local.readUrl]);
	expect(content.get(managed)).toBe(moved.readUrl);
	expect(content.get(linked)).toBe(moved.readUrl);
	folderReference.mockReturnValue(unrelatedPath);
	await storage.retargetLocalReferences([moved], () => [local.readUrl]);
	expect(content.get(unrelated)).toBe("file:///Books/Other.pdf");
	await storage.deleteFromLibrary(moved);
	expect(files.has(managed.path)).toBe(false);
	expect(storage.deletedBookIds().has(id)).toBe(true);
	await storage.retargetLocalReferences([local], () => [moved.readUrl]);
	expect(files.has(managed.path)).toBe(false);
	expect(app.vault.getAbstractFileByPath(unrelatedPath)).toBe(unrelated);
});

it.each(["reference", "move", "metadata"])("recovers a folder link after a %s failure", async phase => {
	const { app, storage, create, content, frontmatter, files } = testVault();
	const source = "Library/Notes/Custom record.md";
	const destination = "Study/Target";
	const target = destination + "/Notes/Custom record.md";
	const marker = { bookId: book.id, refPath: storage.referencePath(book.id) };
	const text = "---\nbookId: " + marker.bookId + "\nrefPath: " + marker.refPath + "\n---\nMy study record.";
	const record = create(source, text);
	frontmatter.set(record, marker);
	const createBinary = app.vault.createBinary;
	const renameFile = app.fileManager.renameFile;
	const processFrontMatter = app.fileManager.processFrontMatter;
	let shouldFail = true;
	const reference = vi.spyOn(app.vault, "createBinary").mockImplementation(async (path, data) => {
		if (shouldFail && phase === "reference" && path.startsWith(destination + "/Files/")) throw new Error("Injected failure");
		return createBinary(path, data);
	});
	const move = vi.spyOn(app.fileManager, "renameFile").mockImplementation(async (file, path) => {
		if (shouldFail && phase === "move") throw new Error("Injected failure");
		await renameFile(file, path);
	});
	vi.spyOn(app.fileManager, "processFrontMatter").mockImplementation(async (file, update) => {
		if (shouldFail && phase === "metadata") throw new Error("Injected failure");
		return processFrontMatter(file, update);
	});
	await expect(storage.linkFolder(book, destination)).rejects.toThrow("Injected failure");
	expect(record.path).toBe(phase === "metadata" ? target : source);
	expect(storage.personals().get(book.id)?.folder).toBeUndefined();
	if (phase === "metadata") frontmatter.delete(record);
	shouldFail = false;
	expect(await storage.linkFolder(book, destination)).toBe(record);
	expect(await storage.linkFolder(book, destination)).toBe(record);
	expect(record.path).toBe(target);
	expect(content.get(record)).toBe(text);
	expect(files.has(source)).toBe(false);
	expect(storage.personals().get(book.id)?.folder).toBe(destination);
	expect(move.mock.calls.filter(([file, path]) => file === record && path === target)).toHaveLength(phase === "move" ? 2 : 1);
	expect(reference.mock.calls.filter(([path]) => path.startsWith(destination + "/Files/"))).toHaveLength(phase === "reference" ? 2 : 1);
});

it("checks occupied note paths before preparing the linked reference", async () => {
	const { storage, create, content, frontmatter, files } = testVault();
	const record = create("Library/Notes/Existing.md", "Book record");
	frontmatter.set(record, { bookId: book.id, refPath: storage.referencePath(book.id) });
	const occupied = create("Study/Notes/Existing.md", "My file");
	const fallback = create("Study/Notes/Book record - Meu livro (12345678).md", "My other file");
	await expect(storage.linkFolder(book, "Study")).rejects.toThrow("A note with that name already exists");
	expect(record.path).toBe("Library/Notes/Existing.md");
	expect(content.get(occupied)).toBe("My file");
	expect(content.get(fallback)).toBe("My other file");
	expect(files.has("Study/Files/Meu livro.pdf")).toBe(false);
});

it("serializes concurrent attempts to link the same book record", async () => {
	const { storage, app, create, frontmatter } = testVault();
	const record = create("Library/Notes/Existing.md", "Book record");
	frontmatter.set(record, { bookId: book.id, refPath: storage.referencePath(book.id) });
	const rename = vi.spyOn(app.fileManager, "renameFile");
	const first = storage.linkFolder(book, "First");
	const second = storage.linkFolder(book, "Second");
	expect(await first).toBe(record);
	expect(await second).toBe(record);
	expect(rename.mock.calls.map(([, path]) => path)).toEqual(["First/Notes/Existing.md", "Second/Notes/Existing.md"]);
	expect(storage.personals().get(book.id)?.folder).toBe("Second");
});
