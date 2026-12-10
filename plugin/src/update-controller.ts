import { App, EventRef } from "obsidian";

export interface UpdateControllerHost {
	readonly statePath: string;
	readonly isBlocked: () => boolean;
	readonly isDeletionMarker: (path: string) => boolean;
	readonly onStatePathChanged: (path: string) => void;
	readonly onDebouncedUpdate: () => void;
	readonly onMetadataResolve: (path: string) => void;
	readonly onMarkdownDeleted: () => void;
	readonly refreshOpenLibrary: (local: boolean) => void;
	readonly saveViewerPage: () => Promise<void>;
	readonly initialRefresh: () => Promise<void>;
}

export class LibraryUpdateController {
	private reloadTimer?: number;

	constructor(
		private readonly app: App,
		private readonly host: UpdateControllerHost,
		private readonly registerInterval: (id: number) => void,
		private readonly registerEvent: (event: EventRef) => void,
	) {}

	start(): void {
		this.registerInterval(window.setInterval(() => void this.host.saveViewerPage(), 1000));
		this.registerInterval(window.setInterval(() => this.host.refreshOpenLibrary(true), 30_000));
		this.registerInterval(window.setInterval(() => this.host.refreshOpenLibrary(false), 60_000));
		this.registerEvent(this.app.metadataCache.on("changed", file => this.update(file.path)));
		this.registerEvent(this.app.metadataCache.on("resolve", file => this.host.onMetadataResolve(file.path)));
		this.registerEvent(this.app.vault.on("create", file => {
			if (this.host.isDeletionMarker(file.path)) this.update(file.path);
		}));
		this.registerEvent(this.app.vault.on("delete", file => {
			this.update(file.path);
			if (file.path.endsWith(".md")) this.host.onMarkdownDeleted();
		}));
		this.registerEvent(this.app.vault.on("rename", (file, previous) => {
			this.update(previous);
			this.update(file.path);
			if (file.path.endsWith(".md")) this.host.onMarkdownDeleted();
		}));
		void this.host.initialRefresh();
	}

	dispose(): void {
		window.clearTimeout(this.reloadTimer);
		this.reloadTimer = undefined;
	}

	private update(path: string): void {
		if (this.host.isBlocked() || !path.startsWith(this.host.statePath + "/")) return;
		this.host.onStatePathChanged(path);
		window.clearTimeout(this.reloadTimer);
		this.reloadTimer = window.setTimeout(() => {
			if (this.host.isBlocked()) return;
			this.host.onDebouncedUpdate();
		}, 150);
	}
}

