import { Menu, Platform, Setting, setIcon } from "obsidian";
import type LibraryPlugin from "./main";
import { endpoint } from "./model";
import { CatalogPendingError } from "./remote";

export type FilterOption = readonly [value: string, label: string];

function showChoiceMenu(button: HTMLButtonElement, options: FilterOption[], value: string,
	select: (value: string) => void, left = false): void {
	const menu = new Menu();
	for (const [key, label] of options) {
		menu.addItem(item => item.setTitle(label).setChecked(key === value).onClick(() => select(key)));
	}
	const rect = button.getBoundingClientRect();
	button.setAttribute("aria-expanded", "true");
	menu.onHide(() => button.setAttribute("aria-expanded", "false"));
	menu.showAtPosition({ x: rect.left, y: rect.bottom + 4, width: rect.width, overlap: true, left }, button.ownerDocument);
}

function addSourceIcon(parent: HTMLElement, icon: string, cls: string): HTMLElement {
	const el = parent.createSpan({ cls, attr: { "aria-hidden": "true" } });
	setIcon(el, icon);
	return el;
}

function settingsGroup(parent: HTMLElement, title?: string, icon?: string): HTMLElement {
	const section = parent.createEl("section", { cls: "ol-settings-section" });
	if (title && icon) {
		const heading = section.createEl("h3");
		setIcon(heading.createSpan({ attr: { "aria-hidden": "true" } }), icon);
		heading.createSpan({ text: title });
	}
	return section.createDiv("ol-settings-group");
}

export function renderLibrarySourceSettings(container: HTMLElement, plugin: LibraryPlugin, onSuccess?: () => void): void {
	const source = settingsGroup(container, onSuccess ? undefined : "Library source", "server");
	let localPath = plugin.localFolder;
	let serverAddress = plugin.origin;
	let sourceType = localPath && Platform.isDesktopApp ? "local" : serverAddress ? "server" : "";
	const location = new Setting(source).setName("Storage location");
	location.settingEl.addClass("ol-storage-location");
	const fields = source.createDiv("ol-source-fields ol-settings-divider");
	let setSourceDisabled: (disabled: boolean) => void = () => {};
	const options: FilterOption[] = [
		["local", Platform.isDesktopApp ? "Local folder" : "Local folder (Desktop only)"],
		["server", "Remote server"],
	];
	const sourceIcon = () => sourceType === "local" ? "folder" : "server";
	const changeSource = (value: string) => { sourceType = value; renderSource(); };
	const renderSource = () => {
		location.setDesc(sourceType === "local"
			? "Read PDFs from a local or shared folder this computer can access."
			: sourceType === "server" || Platform.isMobile
				? "Connect to your library over private HTTPS."
				: "Choose a local folder or connect to a remote server.");
		fields.empty();
		if (!sourceType) return;
		const local = sourceType === "local";
		const row = new Setting(fields).setName(local ? "PDF folder" : "Server address")
			.setDesc(local ? "Enter an absolute path, such as C:\\Books or \\\\files.home\\shares\\books." : "Enter the private HTTPS address of your library server.");
		row.settingEl.addClass("ol-source-setting");
		row.addText(input => {
			if (onSuccess) {
				addSourceIcon(row.controlEl, local ? "folder" : "link", "ol-source-field-icon");
				row.settingEl.appendChild(row.descEl);
			}
			input.setPlaceholder(local ? "C:\\Books" : "https://library.example.ts.net").setValue(local ? localPath : serverAddress);
			input.inputEl.type = "text";
			if (!local) input.inputEl.inputMode = "url";
			input.inputEl.spellcheck = false;
			input.inputEl.setAttribute("aria-label", local ? "PDF folder" : "Server address");
			const actions = fields.createDiv("ol-settings-actions ol-settings-divider");
			const status = actions.createDiv({ cls: "ol-source-status", attr: { role: "status" } });
			const statusIcon = onSuccess ? addSourceIcon(status, "circle-minus", "ol-source-status-icon") : undefined;
			const statusCopy = onSuccess ? status.createDiv("ol-source-status-copy") : undefined;
			const statusTitle = statusCopy?.createDiv("ol-source-status-title");
			const statusDetail = statusCopy?.createDiv("ol-source-status-detail");
			const setState = (state: string, message: string, detail = "", icon = "circle-alert") => {
				status.dataset.state = state;
				actions.dataset.state = state;
				if (statusIcon && statusTitle && statusDetail) {
					setIcon(statusIcon, icon);
					statusTitle.setText(message);
					statusDetail.setText(detail);
				} else status.setText(message);
			};
			const serverOrigin = (value: string) => {
				if (/^(?:smb:\/\/|\\\\|\/\/)/i.test(value.trim())) {
					throw new Error(Platform.isMobile
						? "Your Linux server needs access to the shared folder. Enter the server's private HTTPS address here."
						: "Choose Local folder to use this shared folder directly, or enter your server's private HTTPS address.");
				}
				try { return endpoint(value); } catch { throw new Error("Enter a valid HTTPS server address."); }
			};
			const show = () => {
				input.inputEl.setAttribute("aria-invalid", "false");
				const value = input.getValue();
				let active = local && Boolean(plugin.localFolder) && value === plugin.localFolder;
				if (!local && value.trim()) {
					try { active = !plugin.localFolder && serverOrigin(value) === plugin.origin; }
					catch (error) { input.inputEl.setAttribute("aria-invalid", "true"); setState("error", (error as Error).message); return; }
				}
				if (!active) return setState("idle", local ? "Folder not scanned" : "Connection not tested", "", "circle-minus");
				if (plugin.error) return setState(plugin.connected ? "warning" : "error", plugin.error);
				if (plugin.connected) {
					const books = plugin.books.length + (plugin.books.length === 1 ? " book" : " books");
					return onSuccess ? setState("connected", "Connected", books + " available", "circle-check") : setState("connected", "Connected Â· " + books);
				}
				setState("error", "Unavailable");
			};
			input.onChange(value => { if (local) localPath = value; else serverAddress = value; show(); });
			show();
			const action = actions.createEl("button", { text: local ? "Load books" : "Test connection" });
			if (onSuccess) action.prepend(addSourceIcon(action, "refresh-cw", "ol-source-action-icon"));
			action.addEventListener("click", async () => {
				action.disabled = true; setSourceDisabled(true); input.setDisabled(true);
				setState("busy", local ? "Scanning folder..." : "Testing connection...", "", "clock");
				try {
					if (local) { await plugin.useLocalFolder(input.getValue()); localPath = plugin.localFolder; input.setValue(localPath); }
					else { await plugin.connect(serverOrigin(input.getValue())); serverAddress = plugin.origin; input.setValue(serverAddress); }
					show(); if (!plugin.error) onSuccess?.();
				} catch (error) {
					setState(error instanceof CatalogPendingError ? "warning" : "error", error instanceof Error ? error.message : "Could not set up the library source.");
				} finally { action.disabled = false; setSourceDisabled(false); input.setDisabled(false); }
			});
		});
		if (!local) {
			const guide = fields.createEl("details", { cls: "ol-server-guide" });
			const summary = guide.createEl("summary");
			for (const icon of onSuccess ? ["book-open"] : ["chevron-right", "chevron-down"]) setIcon(summary.createSpan({ cls: "ol-guide-" + icon, attr: { "aria-hidden": "true" } }), icon);
			summary.createSpan({ text: "Server setup guide" });
			if (onSuccess) addSourceIcon(summary, "chevron-right", "ol-source-chevron");
			const steps = guide.createEl("ol");
			steps.createEl("li", { text: "On a Linux computer with access to your PDFs, follow the installation guide to start the library server." });
			steps.createEl("li", { text: "Use Tailscale Serve or an existing private HTTPS proxy to reach the server from this device." });
			steps.createEl("li", { text: "Paste the private HTTPS address above and select Test connection." });
			guide.createEl("a", { text: "Read the full server setup guide", href: "https://github.com/Klawns/folio-shelf/blob/main/docs/server-setup.md" });
		}
	};
	if (Platform.isDesktopApp) {
		const button = location.controlEl.createEl("button", { cls: onSuccess ? "ol-source-select" : "ol-filter-button", attr: { type: "button", "aria-haspopup": "menu", "aria-expanded": "false" } });
		const icon = onSuccess ? addSourceIcon(button, sourceIcon(), "ol-source-field-icon") : undefined;
		const label = button.createSpan(); addSourceIcon(button, "chevron-down", "ol-source-chevron");
		const updateButton = () => { const text = options.find(([value]) => value === sourceType)?.[1] ?? "Choose a source"; label.setText(text); button.setAttribute("aria-label", "Storage location: " + text); if (icon) setIcon(icon, sourceIcon()); };
		updateButton(); button.addEventListener("click", () => showChoiceMenu(button, options, sourceType, value => { if (value !== sourceType) { changeSource(value); updateButton(); } }));
		setSourceDisabled = disabled => { button.disabled = disabled; };
	} else {
		location.addDropdown(selector => {
			const icon = onSuccess ? addSourceIcon(location.controlEl, sourceIcon(), "ol-source-field-icon") : undefined;
			if (onSuccess) addSourceIcon(location.controlEl, "chevron-down", "ol-source-chevron");
			selector.addOption("", "Choose a source"); for (const [value, label] of options) selector.addOption(value, label);
			selector.setValue(sourceType); selector.selectEl.options[0].disabled = true; selector.selectEl.options[1].disabled = true; selector.selectEl.setAttribute("aria-label", "Storage location");
			selector.onChange(value => { if (value === "server") { changeSource(value); if (icon) setIcon(icon, sourceIcon()); } });
			setSourceDisabled = disabled => { selector.setDisabled(disabled); };
		});
	}
	renderSource();
}

