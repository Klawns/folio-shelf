import { pathToFileURL } from "node:url";
import { mkdtemp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { requestUrl } from "obsidian";
import LibraryPlugin from "./main";

vi.mock("obsidian", () => ({
	ItemView: class {},
	Notice: class {},
	Platform: { isMobile: false, isDesktopApp: true },
	Plugin: class {},
	PluginSettingTab: class {},
	requestUrl: vi.fn(),
}));

const sources = process.platform === "win32" && process.env.OBSIDIAN_TEST_UNC === "1"
	? ["local", "UNC"] : ["local"];

it.each(sources)("uses a %s PDF folder for reading and notes without a server and keeps it after a failed switch", async source => {
	const folder = await mkdtemp(join(tmpdir(), "obsidian-library-test-"));
	try {
		const category = join(folder, "Computer Science");
		await mkdir(category);
		await writeFile(join(category, "Book #1.PDF"), "%PDF-1.7");
		await writeFile(join(folder, "Ignore.txt"), "");
		await writeFile(join(folder, "Existing reference.pdf"), "https://books.example.test/book.pdf");
		const openFile = vi.fn();
		const reference = { path: "reference.pdf" };
		const record = { path: "Study/Book.md" };
		const note = { path: "Study/Chapter 1.md" };
		const ensureReference = vi.fn().mockResolvedValue(reference);
		const saveProgress = vi.fn();
		const createStudyNote = vi.fn().mockResolvedValue(note);
		const reconcileReferences = vi.fn();
		const localState = new Map();
		const plugin = new LibraryPlugin();
		Object.assign(plugin, {
			app: {
				loadLocalStorage: key => localState.get(key),
				saveLocalStorage: (key, value) => localState.set(key, structuredClone(value)),
				workspace: {
					getLeavesOfType: () => [], getLeaf: () => ({ openFile }),
					createLeafBySplit: () => ({ openFile }),
				},
			},
			storage: {
				personals: () => new Map(), folderReference: () => undefined, ensureReference,
				reconcileReferences, retargetLocalReferences: vi.fn(),
				saveProgress, note: vi.fn().mockResolvedValue(record), createStudyNote,
			},
		});
		const sourcePath = source === "UNC" ? folder.replace(/^([a-z]):\\/i, "\\\\localhost\\$1$\\") : folder;
		await plugin.useLocalFolder(sourcePath);
		expect(plugin.books).toHaveLength(1);
		const [book] = plugin.books;
		expect(book).toMatchObject({ source: "local", title: "Book #1", category: "Computer Science" });
		expect(book.readUrl).toMatch(/^file:\/\/\/.*Book%20%231\.PDF$/);
		if (source === "UNC") expect(book.readUrl).toMatch(/^file:\/{5}localhost\//i);
		await plugin.openBook(book);
		expect(ensureReference).toHaveBeenCalledWith(book, undefined);
		expect(openFile).toHaveBeenCalledWith(reference, { active: true });
		await plugin.record(book, 3, false, []);
		expect(saveProgress).toHaveBeenCalledWith(expect.objectContaining({ bookId: book.id, page: 3 }));
		const [saved] = saveProgress.mock.lastCall;
		await plugin.openBook(book, saved.page);
		expect(openFile).toHaveBeenLastCalledWith(reference, { active: true, eState: { subpath: "#page=3" } });
		const studyNote = await plugin.createStudyNote(book, "Chapter 1");
		expect(createStudyNote).toHaveBeenCalledWith(book, record, "Chapter 1", plugin.studyTemplate);
		await plugin.openStudyNote(studyNote, book, saved.page);
		expect(openFile).toHaveBeenLastCalledWith(note, { active: true });
		await expect(plugin.useLocalFolder(join(sourcePath, "missing"))).rejects.toThrow("Could not scan this folder");
		if (source === "UNC") {
			await expect(plugin.useLocalFolder("\\\\localhost\\obsidian-library-missing-test-share"))
				.rejects.toThrow("Could not scan this folder");
		}
		await plugin.refresh();
		expect(plugin.books[0].id).toBe(book.id);
		const extra = join(folder, "New.pdf");
		await writeFile(extra, "%PDF-1.7");
		await plugin.refresh();
		expect(plugin.books.map(book => book.title)).toEqual(["Book #1", "New"]);
		await rm(extra);
		await rm(join(category, "Book #1.PDF"));
		await expect(plugin.openBook(book)).rejects.toThrow("Could not find this PDF");
		await plugin.refresh();
		expect(plugin.books).toHaveLength(2);
		expect(plugin.books.find(candidate => candidate.id === book.id)).toMatchObject({ id: book.id, availability: "missing" });
		const [books, ownsReference] = reconcileReferences.mock.lastCall;
		expect(books.find(candidate => candidate.id === book.id)).toMatchObject({ id: book.id, availability: "missing" });
		const restarted = new LibraryPlugin();
		Object.assign(restarted, { app: plugin.app, storage: plugin.storage });
		await restarted.useLocalFolder(sourcePath);
		expect(restarted.books).toHaveLength(2);
		expect(restarted.books.find(candidate => candidate.id === book.id)).toMatchObject({ id: book.id, availability: "missing" });
		await expect(ownsReference(book.id, book.readUrl)).resolves.toBe(true);
		await expect(ownsReference("not-this-device", book.readUrl)).resolves.toBe(false);
		const scans = reconcileReferences.mock.calls.length;
		plugin.localFolder = join(sourcePath, "missing");
		await plugin.refresh();
		expect(reconcileReferences).toHaveBeenCalledTimes(scans);
		expect(requestUrl).not.toHaveBeenCalled();
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}, 40_000);

it.runIf(process.platform === "win32").each(["localhost", "fixture-host"])(
	"recognizes managed UNC references for %s only within the source",
	async host => {
		const { LocalLibraryProvider } = await import("./local");
		const device = "fixture-device";
		const folder = "\\\\" + host + "\\Share";
		const absolute = folder + "\\Book #1.pdf";
		const url = "file://///" + host + "/Share/Book%20%231.pdf";
		const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",
			new TextEncoder().encode(device + "\n" + pathToFileURL(absolute).href)));
		const hex = Array.from(digest.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
		const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
		const provider = new LocalLibraryProvider(folder, device);
		expect(await provider.ownsReference(folder, id, url)).toBe(true);
		expect(await provider.ownsReference(folder + "\\Elsewhere", id, url)).toBe(false);
		expect(await provider.ownsReference(folder, "another-id", url)).toBe(false);
	},
);

it("keeps a PDF identity through rename, moving folders, and restart without merging copies", async () => {
	const folder = await mkdtemp(join(tmpdir(), "folio-identity-"));
	const state = new Map();
	const makePlugin = () => {
		const plugin = new LibraryPlugin();
		Object.assign(plugin, {
			app: {
				loadLocalStorage: key => state.get(key),
				saveLocalStorage: (key, value) => state.set(key, structuredClone(value)),
				workspace: { getLeavesOfType: () => [] },
			},
			storage: { reconcileReferences: vi.fn(), retargetLocalReferences: vi.fn() },
		});
		return plugin;
	};
	try {
		const original = join(folder, "Original.pdf");
		const renamed = join(folder, "Renamed.pdf");
		await writeFile(original, "%PDF-original");
		let plugin = makePlugin();
		await plugin.useLocalFolder(folder);
		const [book] = plugin.books;
		await rename(original, renamed);
		await plugin.refresh();
		expect(plugin.books[0]).toMatchObject({ id: book.id, title: "Renamed" });
		const renamedUrl = plugin.books[0].readUrl;
		const subfolder = join(folder, "Moved");
		await mkdir(subfolder);
		await rename(renamed, join(subfolder, "Renamed.pdf"));
		await writeFile(original, "%PDF-original");
		plugin = makePlugin();
		await plugin.useLocalFolder(folder);
		expect(plugin.books.find(item => item.category === "Moved")?.id).toBe(book.id);
		const copy = plugin.books.find(item => item.title === "Original");
		expect(copy.id).not.toBe(book.id);
		const [, previousURLs] = plugin.storage.retargetLocalReferences.mock.lastCall;
		expect(previousURLs(book.id)).toEqual([book.readUrl, renamedUrl]);
		await rm(original);
		await plugin.refresh();
		await writeFile(original, "%PDF-unrelated");
		await plugin.refresh();
		const replacement = plugin.books.find(item => item.title === "Original");
		expect(replacement.id).not.toBe(copy.id);
		expect(replacement.id).not.toBe(book.id);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});
