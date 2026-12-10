import { App, parseYaml, TFile } from "obsidian";
import { Book, endpoint, validBooks } from "./model";

export interface Snapshot {
	schema: 1;
	origin: string;
	version: string;
	books: Book[];
}

type EnsureFolder = (path: string) => Promise<void>;
type RunWrite = <T>(action: () => Promise<T>) => Promise<T>;

export class CatalogSnapshotStorage {
	constructor(
		private readonly app: App,
		private readonly path: string,
		private readonly ensureFolder: EnsureFolder,
		private readonly runWrite: RunWrite,
	) {}

	async read(): Promise<Snapshot | undefined> {
		const state = await this.metadata();
		if (state?.schema !== 1 || typeof state.origin !== "string" || typeof state.version !== "string"
			|| typeof state.catalog !== "string") return;
		const origin = endpoint(state.origin);
		const books: unknown = JSON.parse(state.catalog);
		if (validBooks(books, origin)) return { schema: 1, origin, version: state.version, books };
	}

	write(state: Snapshot): Promise<void> {
		return this.runWrite(() => this.writeInternal(state));
	}

	private async metadata(): Promise<Record<string, unknown> | undefined> {
		const file = this.app.vault.getAbstractFileByPath(this.path);
		if (!(file instanceof TFile)) return;
		const contents = await this.app.vault.read(file);
		const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(contents);
		if (match) return parseYaml(match[1]) as Record<string, unknown>;
	}

	private async writeInternal(state: Snapshot): Promise<void> {
		const contents = "---\nschema: 1\norigin: " + JSON.stringify(state.origin)
			+ "\nversion: " + JSON.stringify(state.version) + "\ncatalog: "
			+ JSON.stringify(JSON.stringify(state.books)) + "\n---\n";
		await this.ensureFolder(this.path.slice(0, this.path.lastIndexOf("/")));
		const existing = this.app.vault.getAbstractFileByPath(this.path);
		if (existing instanceof TFile) {
			await this.app.vault.process(existing, current => current === contents ? current : contents);
		} else {
			try { await this.app.vault.create(this.path, contents); }
			catch (error) {
				const synced = this.app.vault.getAbstractFileByPath(this.path);
				if (!(synced instanceof TFile)) throw error;
			}
		}
	}
}

