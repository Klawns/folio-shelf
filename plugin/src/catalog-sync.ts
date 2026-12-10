import { Book } from "./model";
import { LibraryStorage } from "./storage";
import { LocalLibraryProvider } from "./local";
import { RemoteLibraryProvider } from "./remote";
import { pausedDuration, reconcileMissingBooks } from "./missing";

export interface LocalCatalogState {
	books: Book[];
	lastSuccessfulScan: number;
	pausedAt?: number;
}

type LocalCatalogRead = Awaited<ReturnType<LocalLibraryProvider["readCatalog"]>>;

export interface CatalogSyncHost {
	readonly storage: LibraryStorage;
	readonly scanInterval: number;
	readonly getLocalFolder: () => string;
	readonly getBooks: () => Book[];
	readonly getCatalogIdentity: () => { origin: string; version: string } | undefined;
	readonly setConnected: (connected: boolean) => void;
	readonly setLastRefresh: (value: Date) => void;
	readonly setError: (value: string) => void;
	readonly setBooks: (books: Book[]) => void;
	readonly applyCatalog: (origin: string, state: { version: string; books: Book[] }) => void;
	readonly hasCatalog: (origin: string, version: string) => boolean;
	readonly reconcileReferences: (books: Book[], owns: (id: string, url: string) => boolean | Promise<boolean>) => Promise<void>;
	readonly regenerateReferences: () => void;
	readonly localCatalogSnapshot: (folder: string) => LocalCatalogState | undefined;
	readonly saveLocalCatalogSnapshot: (folder: string, state: LocalCatalogState) => void;
	readonly localIdentities: (folder: string) => unknown;
	readonly saveLocalIdentities: (folder: string, identities: unknown) => void;
	readonly previousURLs: (provider: LocalLibraryProvider, folder: string) => (id: string) => readonly string[];
	readonly supersededVersions: Map<string, Set<string>>;
}

export class CatalogSyncService {
	constructor(private readonly host: CatalogSyncHost) {}

	async publishLocalCatalog(provider: LocalLibraryProvider, state: LocalCatalogRead): Promise<void> {
		const now = Date.now();
		const previous = this.host.localCatalogSnapshot(state.folder);
		const pausedFor = pausedDuration(previous?.lastSuccessfulScan, previous?.pausedAt, now, this.host.scanInterval);
		const books = reconcileMissingBooks(state.books, previous?.books ?? [], now, pausedFor);
		this.host.saveLocalCatalogSnapshot(state.folder, { books, lastSuccessfulScan: now });
		if (JSON.stringify(this.host.localIdentities(state.folder)) !== JSON.stringify(state.identities)) {
			this.host.saveLocalIdentities(state.folder, state.identities);
		}
		this.host.setBooks(books);
		await this.host.reconcileReferences(books, (id, url) => provider.ownsReference(state.folder, id, url));
		try {
			await this.host.storage.retargetLocalReferences(books, this.host.previousURLs(provider, state.folder));
		} catch {
			this.host.setError("Could not update some moved PDF references. Refresh the library to retry.");
		}
		this.host.setConnected(true);
		this.host.setLastRefresh(new Date());
	}

	async readRemoteCatalog(origin: string, provider: RemoteLibraryProvider): Promise<{ version: string; books: Book[] }> {
		const version = await provider.checkVersion();
		return version && !this.host.getLocalFolder() && this.host.hasCatalog(origin, version)
			? { version, books: this.host.getBooks() } : provider.readCatalog();
	}

	async publishRemoteCatalog(origin: string, state: { version: string; books: Book[] }, provider: RemoteLibraryProvider): Promise<void> {
		const previousBooks = this.host.getBooks();
		const previous = this.host.getCatalogIdentity();
		if (previous?.origin === origin && previous.version !== state.version) {
			const versions = this.host.supersededVersions.get(origin) ?? new Set<string>();
			versions.add(previous.version);
			this.host.supersededVersions.set(origin, versions);
		}
		this.host.supersededVersions.get(origin)?.delete(state.version);
		const changed = !this.host.hasCatalog(origin, state.version);
		if (changed) await this.restoreReplacedBooks(previousBooks, state.books);
		this.host.applyCatalog(origin, state);
		this.host.setConnected(true);
		this.host.setLastRefresh(new Date());
		await this.host.reconcileReferences(state.books, (id, url) => provider.ownsReference(id, url));
		if (changed) this.host.regenerateReferences();
	}

	private async restoreReplacedBooks(previousBooks: Book[], nextBooks: Book[]): Promise<void> {
		if (!previousBooks.length || !nextBooks.length) return;
		const hidden = this.host.storage.deletedBookIds();
		if (!hidden.size) return;
		const nextById = new Map(nextBooks.map(book => [book.id, book]));
		const replaced = previousBooks.flatMap(previous => {
			const next = nextById.get(previous.id);
			if (!next || previous.source !== undefined || !hidden.has(previous.id) || !previous.etag) return [];
			return next.source === undefined && next.availability === "available"
				&& (previous.availability === "missing" || (next.etag && next.etag !== previous.etag)) ? [previous] : [];
		});
		await Promise.all(replaced.map(book => this.host.storage.restoreDeletedBook(book.id)));
	}
}

