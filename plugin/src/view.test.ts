import type { Book, Progress } from "./model";
import { expect, it, vi } from "vitest";
import { Platform } from "obsidian";
import type LibraryPlugin from "./main";
import { LibraryView, renderLibrarySettings } from "./view";

const { menuItems, menuElements, menuLifecycle, focusState, showMenu, picker, showModal, closeModal } = vi.hoisted(() => ({
	showModal: vi.fn(),
	closeModal: vi.fn(),
	menuItems: new Map<string, { checked: boolean; select: () => void }>(),
	menuElements: new Map<string, { focus: () => void; dispatchEvent: (event: { type: string; key?: string; preventDefault?: () => void }) => void }>(),
	menuLifecycle: { hide: undefined as (() => void) | undefined },
	focusState: { activeElement: undefined as unknown },
	showMenu: vi.fn(),
	picker: { choose: (_path: string) => {} },
}));

vi.mock("obsidian", () => {
	class Element {
		tagName = "DIV";
		type = "";
		text = "";
		cls = "";
		style = { setProperty: () => {} };
		disabled = false;
		get options(): Element[] { return this.children; }
		createSpan(options?: { text?: string }): Element { return this.createEl("span", options); }
		value = "";
		dataset: Record<string, string> = {};
		listeners = new Map<string, (event?: any) => void>();
		children: Element[] = [];
		declare parentElement?: Element;
		constructor() { Object.defineProperty(this, "parentElement", { value: undefined, writable: true, configurable: true }); }
		appendChild(child: Element): void { child.parentElement = this; this.children.push(child); }
		prepend(child: Element): void {
			child.parentElement = this;
			this.children = [child, ...this.children.filter(element => element !== child)];
		}
		createEl(tag: string, options?: { text?: string; cls?: string; type?: string; attr?: Record<string, string> }): Element {
			const child = new Element();
			child.tagName = tag.toUpperCase();
			child.text = options?.text ?? "";
			child.cls = options?.cls ?? "";
			child.type = options?.type ?? "";
			for (const [name, value] of Object.entries(options?.attr ?? {})) child.setAttribute(name, value);
			child.parentElement = this;
			this.children.push(child);
			return child;
		}
		createDiv(options?: string | { text?: string }): Element {
			return this.createEl("div", typeof options === "string" ? { cls: options } : options);
		}
		getBoundingClientRect() { return { left: 10, bottom: 50, width: 200 }; }
		addClass(...classes: string[]): void { this.cls = [...new Set([...this.cls.split(/\s+/), ...classes])].filter(Boolean).join(" "); }
		addEventListener(event: string, listener: (event?: any) => void): void { this.listeners.set(event, listener); }
		dispatchEvent(event: any): void {
			this.listeners.get(event.type)?.(event);
			this.parentElement?.dispatchEvent(event);
		}
		querySelector(selector: string): Element | null {
			if (selector.startsWith(".")) {
				const className = selector.slice(1);
				for (const child of this.children) {
					if (child.cls.split(/\s+/).includes(className)) return child;
					const match = child.querySelector(selector);
					if (match) return match;
				}
			}
			return null;
		}
		find(text: string): Element | undefined {
			if (this.text === text) return this;
			for (const child of this.children) {
				const match = child.find(text);
				if (match) return match;
			}
		}
		attrs = new Map<string, string>();
		setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
		getAttribute(name: string): string | undefined { return this.attrs.get(name); }
		removeAttribute(name: string): void { this.attrs.delete(name); }
		empty(): void { this.children = []; this.text = ""; }
		setText(text: string): void { this.empty(); this.text = text; }
		get focused(): boolean { return focusState.activeElement === this; }
		get ownerDocument(): { activeElement: Element | undefined } { return { activeElement: focusState.activeElement as Element | undefined }; }
		closest(selector: string): Element | null {
			let current: Element | undefined = this;
			while (current) {
				if (selector === ".modal" && current.cls.split(/\s+/).includes("modal")) return current;
				current = current.parentElement;
			}
			return null;
		}
		focus(): void { focusState.activeElement = this; }
	}

	return {
		Modal: class {
			contentEl = new Element();
			onClose = (): void => {};
			setTitle(): void {}
			open(): void {
				this.contentEl.addClass("modal");
				this.contentEl.addEventListener("keydown", event => { if (event.key === "Escape") this.close(); });
				showModal(this.contentEl);
			}
			close(): void { closeModal(); this.onClose(); }
		},
		ItemView: class {
			contentEl = new Element();
			open(): Promise<void> { return this.onOpen(); }
			async onOpen(): Promise<void> {}
		},
		Menu: class {
			constructor() { menuItems.clear(); menuElements.clear(); menuLifecycle.hide = undefined; }
			addItem(build: (item: {
				setTitle: (title: string) => typeof item;
				setChecked: (checked: boolean) => typeof item;
				setIcon: (icon: string) => typeof item;
				onClick: (select: () => void) => void;
			}) => void) {
				let title = "";
				let checked = false;
				let select = () => {};
				const element = new Element();
				element.setAttribute("role", "menuitem");
				element.setAttribute("aria-label", title);
				const item = {
					setTitle: (value: string) => { title = value; element.setAttribute("aria-label", value); return item; },
					setChecked: (value: boolean) => { checked = value; return item; },
					setIcon: () => item,
					onClick: (action: () => void) => {
						select = action;
						menuItems.set(title, { checked, select });
						menuElements.set(title, element);
						element.addEventListener("click", () => { select(); menuLifecycle.hide?.(); });
						element.addEventListener("keydown", event => {
							if (event.key === "Escape") {
								menuLifecycle.hide?.();
								event.preventDefault();
								return;
							}
							if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
							const items = [...menuElements.values()];
							const index = items.indexOf(element);
							items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
							event.preventDefault();
						});
					},
				};
				build(item);
			}
			addSeparator(): void {}
			onHide(hide: () => void): void { menuLifecycle.hide = hide; }
			showAtPosition = (...args: unknown[]) => {
				showMenu(...args);
				menuElements.values().next().value?.focus();
				return this;
			};
		},
		SuggestModal: class {
			setPlaceholder(): void {}
			onClose(): void {}
			open(): void {
				picker.choose = path => {
					this.onClose();
					this.onChooseSuggestion(path);
				};
			}
			onChooseSuggestion(_path: string): void {}
		},
		Platform: { isMobile: false, isDesktopApp: true },
		setIcon: () => {},
		setTooltip: () => {},
		Setting: class {
			settingEl: Element;
			descEl = new Element();
			get controlEl(): Element { return this.settingEl; }
			constructor(root: Element) { this.settingEl = root.createDiv(); }
			setName(text: string): this { this.settingEl.text = text; return this; }
			setDesc(text: string): this {
				this.descEl.setText(text);
				if (this.settingEl.text === "Storage location" && !this.settingEl.children.includes(this.descEl)) {
					this.settingEl.appendChild(this.descEl);
				}
				return this;
			}
			setHeading(): this { return this; }
			addDropdown(callback: (control: object) => void): this {
				const selectEl = this.settingEl.createEl("select");
				const control = {
					selectEl,
					addOption: (_value: string, text: string) => { selectEl.createEl("option", { text }); return control; },
					setValue: (value: string) => { selectEl.value = value; return control; },
					setDisabled: () => control,
					onChange: (change: (value: string) => void) => selectEl.addEventListener("change", () => change(selectEl.value)),
				};
				callback(control);
				return this;
			}
			addButton(callback: (control: object) => void): this {
				const buttonEl = this.settingEl.createEl("button");
				const control = {
					buttonEl,
					setButtonText: (text: string) => { buttonEl.setText(text); return control; },
					setCta: () => control,
					setWarning: () => control,
					setDisabled: (disabled: boolean) => { buttonEl.disabled = disabled; return control; },
					onClick: (click: () => void) => buttonEl.addEventListener("click", click),
				};
				callback(control);
				return this;
			}
			addSlider(): this { return this; }
			addToggle(): this { return this; }
			addText(callback: (control: object) => void): this {
				const inputEl = this.settingEl.createEl("input");
				const control = {
					inputEl,
					setValue: (value: string) => { inputEl.value = value; return control; },
					getValue: () => inputEl.value,
					setPlaceholder: () => control,
					setDisabled: () => control,
					onChange: (change: (value: string) => void) => inputEl.addEventListener("input", () => change(inputEl.value)),
				};
				callback(control);
				return this;
			}
		},
	};
});

type TestElement = {
	tagName: string;
	type: string;
	text: string;
	value: string;
	cls: string;
	disabled: boolean;
	hidden?: boolean;
	dataset: Record<string, string>;
	parentElement?: TestElement;
	attrs: Map<string, string>;
	children: TestElement[];
	listeners: Map<string, (event?: any) => void>;
	focus(): void;
	dispatchEvent(event: any): void;
};

function testElements(root: TestElement): TestElement[] {
	return [root, ...root.children.flatMap(testElements)];
}

type TextNode = { text: string; children: TextNode[] };

function renderedText(root: TextNode): string {
	return [root.text, ...root.children.map(renderedText)].filter(Boolean).join(" ");
}

function pressKey(target: TestElement, key: string, shiftKey = false): void {
	const event = { type: "keydown", key, shiftKey, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
	target.dispatchEvent(event);
	if (key === "Tab" && !event.defaultPrevented) {
		let root = target;
		while (root.parentElement) root = root.parentElement;
		const controls = testElements(root).filter(element => ["BUTTON", "INPUT", "SELECT", "SUMMARY", "A"].includes(element.tagName)
			&& !element.disabled && !element.hidden);
		const index = controls.indexOf(focusState.activeElement as TestElement);
		controls[(index + (shiftKey ? controls.length - 1 : 1)) % controls.length]?.focus();
		return;
	}
	if ((target.tagName === "BUTTON" || target.attrs.get("role") === "menuitem") && (key === "Enter" || key === " ")
		&& !event.defaultPrevented) target.dispatchEvent({ type: "click", preventDefault() {} });
	if (target.tagName === "INPUT" && !event.defaultPrevented) {
		if (key === "Backspace") target.value = target.value.slice(0, -1);
		else if (key.length === 1) target.value += key;
		else return;
		target.dispatchEvent({ type: "input", preventDefault() {} });
	}
}

function tabTo(root: TestElement, target: TestElement): void {
	for (let index = 0; index <= testElements(root).length; index++) {
		if (focusState.activeElement === target) return;
		const active = focusState.activeElement as TestElement | undefined;
		pressKey(active ?? root, "Tab");
	}
	throw new Error("Could not reach the target with Tab navigation");
}

function typeKeys(target: TestElement, value: string): void {
	for (const key of value) pressKey(target, key);
}

it("renders the library when Obsidian opens the workspace view", async () => {
	const plugin = {
		storage: { personals: () => new Map(), progress: () => new Map(), deletedBookIds: () => new Set(["test-11"]) },
		books: Array.from({ length: 12 }, (_, i) => ({
			id: "test-" + i, title: "Test book " + (i + 1), author: "Test author",
			category: "Test", availability: "available", pageCount: 100,
		})),
		origin: "https://books.example.test",
		pdfPlusStatus: () => "enabled",
		refresh: vi.fn(),
		libraryViewOpened: vi.fn(),
		run: (action: () => Promise<unknown>) => action(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);

	await (view as unknown as { open(): Promise<void> }).open();
	expect(plugin.libraryViewOpened).toHaveBeenCalledOnce();
	const header = (view.contentEl as unknown as { children: { children: Array<HTMLButtonElement & { text: string; cls: string }> }[] }).children[0];
	const refresh = header.children.find(button => button.getAttribute("aria-label") === "Refresh library")!;
	expect(header.children.some(button => button.text.includes("Last refreshed"))).toBe(false);
	expect(header.children.some(button => button.cls === "ol-secondary")).toBe(false);
	expect(refresh.hidden).toBe(false);
	expect(refresh.disabled).toBe(false);
	(refresh as unknown as { listeners: Map<string, () => void> }).listeners.get("click")!();
	expect(plugin.refresh).toHaveBeenCalledOnce();
	plugin.busy = true;
	await view.render();
	expect(refresh.disabled).toBe(true);

	const content = view.contentEl as unknown as { find: (text: string) => { listeners: Map<string, () => void> } | undefined };
	expect(renderedText(content as unknown as TestElement)).toContain("Test book 10");
	expect(renderedText(content as unknown as TestElement)).not.toContain("Test book 11");
	expect(renderedText(content as unknown as TestElement)).toContain("Page 1 of 2");
	expect(renderedText(content as unknown as TestElement)).toContain("All books");
	expect(renderedText(content as unknown as TestElement)).not.toContain("New note");
	expect(renderedText(content as unknown as TestElement)).toContain("Not started");
	const connection = testElements(view.contentEl as unknown as TestElement)
		.find(element => element.attrs.get("aria-label") === "Refreshing. Show library connection")!;
	expect(connection.dataset.connected).toBe("false");
	expect(renderedText(content as unknown as TestElement)).not.toContain("Open notes");
	expect(renderedText(content as unknown as TestElement)).toContain("Test author");
	content.find("Next")!.listeners.get("click")!();
	expect(renderedText(content as unknown as TestElement)).toContain("Page 2 of 2");
	expect(renderedText(content as unknown as TestElement)).toContain("Test book 11");
	expect(renderedText(content as unknown as TestElement)).not.toContain("Test book 12");
	content.find("Previous")!.listeners.get("click")!();
	expect(renderedText(content as unknown as TestElement)).toContain("Page 1 of 2");
});

it("exposes accessible native controls for search, cards, and pagination", async () => {
	focusState.activeElement = undefined;
	const books = Array.from({ length: 12 }, (_, index) => ({ id: "book-" + index, title: "Book " + index,
		author: "Author", category: "Fiction", availability: "available", pageCount: 100 }));
	const plugin = {
		storage: { personals: () => new Map(), progress: () => new Map(), deletedBookIds: () => new Set() },
		books,
		origin: "https://books.example.test", pdfPlusStatus: () => "enabled", libraryViewOpened: vi.fn(),
		openBook: vi.fn(),
		run: (action: () => Promise<unknown>) => action(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	await view.onOpen();
	const root = view.contentEl as unknown as TestElement;
	const controls = testElements(root);
	const search = controls.find(node => node.tagName === "INPUT" && node.attrs.get("aria-label") === "Search by title or author")!;
	const open = controls.find(node => node.tagName === "BUTTON" && node.attrs.get("aria-label") === "Open Book 0")!;
	const options = controls.find(node => node.tagName === "BUTTON" && node.attrs.get("aria-label") === "Options for Book 0")!;
	const navigation = controls.find(node => node.tagName === "NAV" && node.attrs.get("aria-label") === "Library pages")!;
	const pageButtons = testElements(navigation).filter(node => node.tagName === "BUTTON");

	expect(search.type).toBe("search");
	expect(open.tagName).toBe("BUTTON");
	expect(open.attrs.get("aria-label")).toBe("Open Book 0");
	expect(options.tagName).toBe("BUTTON");
	expect(options.attrs.get("aria-label")).toBe("Options for Book 0");
	expect(pageButtons.map(button => button.text)).toEqual(["Previous", "Next"]);
	expect(pageButtons.every(button => button.tagName === "BUTTON")).toBe(true);
	tabTo(root, open);
	pressKey(open, "Enter");
	expect(plugin.openBook).toHaveBeenCalledWith(books[0], undefined, false);
	tabTo(root, options);
	pressKey(options, " ");
	expect(menuItems.has("Open book")).toBe(true);
	expect((focusState.activeElement as TestElement).attrs.get("aria-label")).toBe("Open book");
	pressKey(menuElements.get("Open book") as TestElement, "Enter");
	expect(plugin.openBook).toHaveBeenCalledTimes(2);
});

it("keeps search keyboard focus and moves focus to the first card after paging", async () => {
	focusState.activeElement = undefined;
	const books = Array.from({ length: 12 }, (_, index) => ({ id: "book-" + index, title: "Book " + index,
		author: "Author", category: "Fiction", availability: "available", pageCount: 100 }));
	const plugin = {
		storage: { personals: () => new Map(), progress: () => new Map(), deletedBookIds: () => new Set() },
		books, origin: "https://books.example.test", pdfPlusStatus: () => "enabled", libraryViewOpened: vi.fn(),
		run: (action: () => Promise<unknown>) => action(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	await view.onOpen();
	const root = view.contentEl as unknown as TestElement;
	const search = testElements(root).find(node => node.tagName === "INPUT")!;
	tabTo(root, search);
	typeKeys(search, "Book 1");
	expect(focusState.activeElement).toBe(search);
	expect(testElements(root).filter(node => node.attrs.get("aria-label")?.startsWith("Open "))
		.map(node => node.attrs.get("aria-label"))).toEqual(["Open Book 1", "Open Book 10", "Open Book 11"]);
	for (const _ of "Book 1") pressKey(search, "Backspace");
	const next = testElements(root).find(node => node.text === "Next")!;
	tabTo(root, next);
	pressKey(next, "Enter");
	const firstCard = testElements(root).find(node => node.tagName === "BUTTON" && node.attrs.get("aria-label") === "Open Book 10")!;
	expect(focusState.activeElement).toBe(firstCard);
	expect(renderedText(root)).toContain("Page 2 of 2");
});

it("keeps new note creation pending and lets the user retry after failure", async () => {
	let rejectFirstAttempt!: (error: Error) => void;
	let resolveRetry!: (note: { path: string }) => void;
	const firstAttempt = new Promise<void>((_, reject) => { rejectFirstAttempt = reject; });
	const retry = new Promise<{ path: string }>(resolve => { resolveRetry = resolve; });
	const createStudyNote = vi.fn().mockReturnValueOnce(firstAttempt).mockReturnValueOnce(retry);
	const plugin = {
		createStudyNote,
		openStudyNote: vi.fn(),
		run: async (action: () => Promise<void>) => { await action().catch(() => {}); },
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	const book = { id: "book", availability: "available" };
	closeModal.mockClear();
	(view as unknown as { studyNoteDialog(book: object): void }).studyNoteDialog(book);
	const modal = showModal.mock.lastCall![0];
	const field = modal.find("Filename").children[0];
	const button = modal.find("Create and study");
	const click = button.listeners.get("click");
	const enter = () => field.listeners.get("keydown")({ key: "Enter", preventDefault() {} });
	field.value = "Chapter 2";
	field.listeners.get("input")();

	const pending = click();
	expect(button.find("Creating and openingâ€¦")).toBeDefined();
	expect(button.children.some((child: { cls: string }) => child.cls === "ol-study-note-spinner")).toBe(true);
	expect(field.disabled).toBe(true);
	expect(button.disabled).toBe(true);
	await click();
	enter();
	expect(createStudyNote).toHaveBeenCalledTimes(1);
	expect(closeModal).not.toHaveBeenCalled();

	rejectFirstAttempt(new Error("Could not create note"));
	await pending;
	expect(closeModal).not.toHaveBeenCalled();
	expect(button.text).toBe("Create and study");
	expect(button.children).toHaveLength(0);
	expect(field.disabled).toBe(false);
	expect(button.disabled).toBe(false);
	expect(field.value).toBe("Chapter 2");

	enter();
	expect(createStudyNote).toHaveBeenCalledTimes(2);
	expect(createStudyNote).toHaveBeenLastCalledWith(book, "Chapter 2");
	expect(closeModal).not.toHaveBeenCalled();
	resolveRetry({ path: "Study/Notes/Chapter 2.md" });
	await vi.waitFor(() => expect(closeModal).toHaveBeenCalledTimes(1));
});

it.each(["modal", "settings"] as const)("loads a desktop folder from the %s source menu", async surface => {
	focusState.activeElement = undefined;
	const plugin = {
		localFolder: "",
		storage: { root: "Library" },
		origin: "https://books.example.test",
		books: [{}],
		appearance: { layout: "grid", coverSize: 150 },
		useLocalFolder: vi.fn(function (this: LibraryPlugin, path: string) {
			this.localFolder = path;
			this.connected = true;
		}),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	const close = vi.fn();
	renderLibrarySettings(view.contentEl, plugin, surface === "modal" ? close : undefined);

	type Element = {
		tagName: string;
		value: string;
		children: Element[];
		listeners: Map<string, () => unknown>;
		attrs: Map<string, string>;
		find(text: string): Element | undefined;
		getAttribute(name: string): string | undefined;
	};
	const content = view.contentEl as unknown as Element;
	expect(content.find("Connect to your library over private HTTPS.")).toBeDefined();
	const address = content.find("Server address")!.children.find(child => child.value === plugin.origin)!;
	address.value = "http://books.example.test";
	address.listeners.get("input")!();
	expect(content.find("Enter a valid HTTPS server address.")).toBeDefined();
	address.value = "\\\\files.home\\shares\\books";
	address.listeners.get("input")!();
	expect(content.find("Choose Local folder to use this shared folder directly, or enter your serverâ€™s private HTTPS address.")).toBeDefined();
	const selector = content.find("Storage location")!.children.find(child => child.find("Remote server"))!;
	expect(selector.tagName).toBe("BUTTON");
	expect(selector.getAttribute("aria-haspopup")).toBe("menu");
	expect(selector.getAttribute("aria-expanded")).toBe("false");
	tabTo(view.contentEl as unknown as TestElement, selector as unknown as TestElement);
	pressKey(selector as unknown as TestElement, "Enter");
	expect(selector.getAttribute("aria-expanded")).toBe("true");
	expect((focusState.activeElement as TestElement).attrs.get("aria-label")).toBe("Local folder");
	expect(showMenu).toHaveBeenLastCalledWith({ x: 10, y: 54, width: 200, overlap: true, left: false }, expect.any(Object));
	expect(menuItems.get("Remote server")?.checked).toBe(true);
	expect(menuItems.get("Local folder")?.checked).toBe(false);
	pressKey(menuElements.get("Local folder") as TestElement, "Enter");
	expect(selector.getAttribute("aria-expanded")).toBe("false");
	expect((focusState.activeElement as TestElement).attrs.get("aria-label")).toBe("Storage location: Local folder");
	expect(content.find("Read PDFs from a local or shared folder this computer can access.")).toBeDefined();
	expect(selector.find("Local folder")).toBeDefined();
	pressKey(selector as unknown as TestElement, "Enter");
	expect(menuItems.get("Local folder")?.checked).toBe(true);
	pressKey(menuElements.get("Local folder") as TestElement, "Enter");
	expect(selector.getAttribute("aria-expanded")).toBe("false");
	expect((focusState.activeElement as TestElement).attrs.get("aria-label")).toBe("Storage location: Local folder");
	expect(content.find("Server address")).toBeUndefined();
	const [input] = content.find("PDF folder")!.children;
	input.value = "D:\\Books";
	await content.find("Load books")!.listeners.get("click")!();
	expect(plugin.useLocalFolder).toHaveBeenCalledWith("D:\\Books");
	if (surface === "modal") {
		expect(content.find("Connected")).toBeDefined();
		expect(content.find("1 book available")).toBeDefined();
		expect(close).toHaveBeenCalledOnce();
	} else {
		expect(content.find("Connected \u00b7 1 book")).toBeDefined();
	}
});

it("operates accessible settings controls with the keyboard", () => {
	focusState.activeElement = undefined;
	vi.stubGlobal("window", { clearTimeout: vi.fn(), setTimeout: vi.fn(() => 0) });
	try {
	const plugin = {
		localFolder: "", origin: "https://books.example.test", books: [], storage: { root: "Library" },
		studyRoot: "Study", studyTemplate: "", appearance: { layout: "grid", coverSize: 150, showProgress: true },
		saveSettings: vi.fn().mockResolvedValue(undefined), redraw: vi.fn(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	renderLibrarySettings(view.contentEl, plugin);
	const root = view.contentEl as unknown as TestElement;
	const controls = testElements(root);
	const notes = controls.find(node => node.tagName === "INPUT" && node.attrs.get("aria-label") === "Notes folder");
	const dataFolder = controls.find(node => node.tagName === "INPUT" && node.attrs.get("aria-label") === "Library data folder");
	const source = controls.find(node => node.tagName === "BUTTON" && node.attrs.get("aria-label") === "Storage location: Remote server");
	const layout = controls.find(node => node.attrs.get("role") === "group" && node.attrs.get("aria-label") === "Default view");
	const [grid, list] = layout!.children.filter(node => node.tagName === "BUTTON");

	expect(notes).toBeDefined();
	expect(dataFolder).toBeDefined();
	expect(source?.attrs.get("aria-haspopup")).toBe("menu");
	expect(grid.attrs.get("aria-pressed")).toBe("true");
	expect(list.attrs.get("aria-pressed")).toBe("false");
	tabTo(root, list);
	pressKey(list, "Enter");
	expect(plugin.appearance.layout).toBe("list");
	expect(grid.attrs.get("aria-pressed")).toBe("false");
	expect(list.attrs.get("aria-pressed")).toBe("true");
	} finally {
		vi.unstubAllGlobals();
	}
});

it("offers only the remote source and explains shared folders on mobile", () => {
	const platform = Platform as { isMobile: boolean; isDesktopApp: boolean };
	const original = platform.isMobile;
	platform.isMobile = true;
	platform.isDesktopApp = false;
	try {
		const plugin = { localFolder: "D:\\Books", origin: "https://books.example.test", books: [] } as unknown as LibraryPlugin;
		const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
		renderLibrarySettings(view.contentEl, plugin, vi.fn());

		type Element = { text: string; value: string; disabled: boolean; children: Element[]; listeners: Map<string, () => unknown>; find(text: string): Element | undefined };
		const content = view.contentEl as unknown as Element;
		expect(content.find("Connect to your library over private HTTPS.")).toBeDefined();
		const selector = content.find("Storage location")!.children.find(child => child.find("Remote server"))!;
		expect(selector.children.map(option => option.text)).toEqual(["Choose a source", "Local folder (Desktop only)", "Remote server"]);
		expect(selector.children[1].disabled).toBe(true);
		expect(selector.value).toBe("server");
		expect(content.find("PDF folder")).toBeUndefined();
		const address = content.find("Server address")!.children.find(child => child.value === plugin.origin)!;
		address.value = "smb://files.home/books";
		address.listeners.get("input")!();
		expect(content.find("Your Linux server needs access to the shared folder. Enter the serverâ€™s private HTTPS address here.")).toBeDefined();
	} finally {
		platform.isMobile = original;
		platform.isDesktopApp = true;
	}
});

it("describes the available sources before the first desktop selection", () => {
	const plugin = { localFolder: "", origin: "" } as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	renderLibrarySettings(view.contentEl, plugin, vi.fn());
	expect((view.contentEl as unknown as { find(text: string): unknown })
		.find("Choose a local folder or connect to a remote server.")).toBeDefined();
});

it("resumes the most recently read available book at its saved page", async () => {
	const openBook = vi.fn();
	const books = ["earlier", "recent", "unavailable"].map(id => ({
		id, title: id, category: "Test", availability: id === "unavailable" ? "missing" : "available",
	}));
	const progress = new Map(books.map((book, index) => [book.id, [{
		id: book.id, bookId: book.id, parents: [], page: 20 + index,
		updatedAt: "2026-11-2" + index, completed: false,
	}]]));
	const plugin = {
		books, openBook, origin: "https://books.example.test", connected: true,
		storage: { personals: () => new Map(), progress: () => progress, deletedBookIds: () => new Set() },
		pdfPlusStatus: () => "enabled",
		libraryViewOpened: vi.fn(),
		run: (action: () => Promise<unknown>) => action(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);

	await view.onOpen();

	type Node = { text: string; cls: string; children: Node[]; listeners: Map<string, () => unknown> };
	const content = view.contentEl as unknown as Node;
	const shelf = content.children.flatMap(node => node.children).find(node => node.cls === "ol-resume")!;
	expect(shelf.children).toHaveLength(2);
	const [latest, earlier] = shelf.children;
	expect(renderedText(latest)).toContain("recent");
	expect(renderedText(earlier)).toContain("earlier");
	await latest.listeners.get("click")!();
	Object.assign(view, { sort: "reading" });
	await view.render();
	const grid = content.children.flatMap(node => node.children).find(node => node.cls === "ol-grid")!;
	expect(grid.children).toHaveLength(2);
	expect(renderedText(grid.children[0])).toContain("recent");
	expect(renderedText(grid.children[1])).toContain("earlier");
	progress.clear();
	await view.render();
	expect(content.children.flatMap(node => node.children).some(node => node.cls === "ol-resume")).toBe(false);
	expect(openBook).toHaveBeenCalledExactlyOnceWith(books[1], 21, false);
});

it("keeps missing books out of All books and offers confirmed recovery actions", async () => {
	const available: Book = { ...progressBook, title: "Available" };
	const missing: Book = { ...progressBook, id: "22345678-1234-1234-1234-123456789abc", title: "Missing",
		availability: "missing", missingSince: new Date(Date.now() - 60_000).toISOString() };
	const removeMissingBook = vi.fn().mockResolvedValue(undefined);
	const plugin = {
		books: [available, missing], origin: "https://library.example", connected: true,
		storage: { personals: () => new Map(), progress: () => new Map(), deletedBookIds: () => new Set() },
		pdfPlusStatus: () => "enabled", libraryViewOpened: vi.fn(), refresh: vi.fn().mockResolvedValue(undefined), removeMissingBook,
		run: (action: () => Promise<unknown>) => action(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	await view.onOpen();
	type Node = { text: string; cls: string; children: Node[]; listeners: Map<string, () => unknown>; find(text: string): Node | undefined };
	const content = view.contentEl as unknown as Node;
	const grid = () => content.children.flatMap(node => node.children).find(node => node.cls === "ol-grid")!;
	expect(renderedText(grid())).toContain("Available");
	expect(renderedText(grid())).not.toContain("Missing");
	content.find("Missing (1)")!.listeners.get("click")!();
	expect(renderedText(grid())).toContain("Missing");
	expect(renderedText(grid())).toContain("Removal in");
	const menu = view as unknown as { bookMenu(book: Book): unknown; removeMissingDialog(book: Book): void };
	menu.bookMenu(missing);
	expect(menuItems.has("Restore and check source...")).toBe(true);
	expect(menuItems.has("Remove permanently...")).toBe(true);

	showModal.mockClear();
	closeModal.mockClear();
	menu.removeMissingDialog(missing);
	const modal = showModal.mock.lastCall![0] as unknown as Node;
	expect(renderedText(modal)).toContain("reading history are kept");
	await modal.find("Remove permanently")!.listeners.get("click")!();
	expect(removeMissingBook).toHaveBeenCalledExactlyOnceWith(missing);
	expect(closeModal).toHaveBeenCalledOnce();
});

it.each(["Enter", "blur", "picker"])("submits a data folder once via %s and restores it on cancellation", async trigger => {
	const changeDataFolder = vi.fn().mockResolvedValue(false);
	const { field, browse } = dataStorageControls(changeDataFolder);
	const blur = () => field.listeners.get("blur")!({});
	field.value = trigger === "picker" ? "Draft" : "New folder";
	field.listeners.get("input")!({});
	if (trigger === "Enter") {
		field.listeners.get("keydown")!({ key: "Enter", preventDefault: vi.fn() });
	} else if (trigger === "picker") {
		field.listeners.get("blur")!({ relatedTarget: browse });
		browse.listeners.get("click")!({});
		blur();
		expect(changeDataFolder).not.toHaveBeenCalled();
		picker.choose("New folder");
	}
	blur();
	await Promise.resolve();
	blur();
	expect(changeDataFolder).toHaveBeenCalledExactlyOnceWith("New folder", expect.any(Function));
	expect(field.value).toBe("Library");
});

it("shows the data conflict and resumes the pending data move", async () => {
	const changeDataFolder = vi.fn();
	const { plugin, field, resume, content } = dataStorageControls(changeDataFolder);
	changeDataFolder.mockImplementationOnce(async () => {
		plugin.dataMigration = { to: "New folder" } as LibraryPlugin["dataMigration"];
		throw new Error("Conflict at New folder/_refs");
	}).mockImplementationOnce(async () => {
		plugin.dataMigration = undefined;
		Object.assign(plugin.storage, { root: "New folder" });
		return true;
	});
	expect(resume.hidden).toBe(true);
	field.value = "New folder";
	field.listeners.get("blur")!({});
	await Promise.resolve();
	expect(field.disabled).toBe(true);
	expect(field.attrs.get("aria-invalid")).toBe("true");
	expect(content.find("Conflict at New folder/_refs")).toBeDefined();
	expect(resume.hidden).toBe(false);
	resume.listeners.get("click")!({});
	await Promise.resolve();
	expect(changeDataFolder).toHaveBeenCalledTimes(2);
	expect(field.value).toBe("New folder");
	expect(field.disabled).toBe(false);
	expect(field.attrs.has("aria-invalid")).toBe(false);
	expect(content.find("Conflict at New folder/_refs")).toBeUndefined();
	expect(resume.hidden).toBe(true);
});

function dataStorageControls(changeDataFolder: ReturnType<typeof vi.fn>) {
	const plugin = {
		app: { vault: { getAllFolders: () => [{ path: "New folder" }] } },
		localFolder: "",
		origin: "",
		books: [],
		storage: { root: "Library" },
		appearance: { layout: "grid", coverSize: 150 },
		changeDataFolder,
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	renderLibrarySettings(view.contentEl, plugin);
	type Element = {
		children: Element[];
		listeners: Map<string, (event: object) => void>;
		attrs: Map<string, string>;
		value: string;
		disabled: boolean;
		hidden: boolean;
		find(text: string): Element | undefined;
	};
	const content = view.contentEl as unknown as Element;
	const [field, browse, resume] = content.find("Library data folder")!.children;
	return { plugin, field, browse, resume, content };
}

it("omits the PDF link action for unavailable books", () => {
	const plugin = { storage: {} } as unknown as LibraryPlugin;
	const view = new LibraryView({} as never, plugin);
	const menu = view as unknown as { bookMenu(book: Book): unknown };
	const book: Book = {
		id: "12345678-1234-1234-1234-123456789abc", title: "Book", category: "Test", format: "pdf",
		readUrl: "https://library.example/file", sizeBytes: 10, etag: "tag",
		lastModified: "2026-01-01T00:00:00Z", availability: "missing",
	};
	menu.bookMenu(book);
	expect(menuItems.has("Copy PDF link")).toBe(false);
	menu.bookMenu({ ...book, availability: "available" });
	expect(menuItems.has("Copy PDF link")).toBe(true);
});

it("returns keyboard focus to the card action when its options menu closes with Escape", () => {
	focusState.activeElement = undefined;
	const book: Book = { ...progressBook, title: "Keyboard guide" };
	const plugin = { storage: { personals: () => new Map(), progress: () => new Map() } } as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	const button = view.contentEl.createEl("button") as unknown as TestElement;
	button.attrs.set("aria-label", "Options for Keyboard guide");
	const menu = (view as unknown as { bookMenu(book: Book, returnFocus: HTMLElement): { showAtPosition: () => unknown } })
		.bookMenu(book, button as unknown as HTMLElement);
	menu.showAtPosition();
	const firstItem = focusState.activeElement as TestElement;
	pressKey(firstItem, "Escape");

	expect(focusState.activeElement).toBe(button);
});

it("opens a saved note again without submitting another vault write", async () => {
	const note = { path: "Study/Notes/Chapter 1.md" };
	const createStudyNote = vi.fn().mockResolvedValue(note);
	const openStudyNote = vi.fn().mockRejectedValueOnce(new Error("Could not open note")).mockResolvedValueOnce(undefined);
	const plugin = {
		createStudyNote, openStudyNote,
		run: async (action: () => Promise<void>) => { await action().catch(() => {}); },
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	const book = { id: "book", availability: "missing" };
	closeModal.mockClear();
	(view as unknown as { studyNoteDialog(book: object): void }).studyNoteDialog(book);
	const modal = showModal.mock.lastCall![0];
	const field = modal.find("Filename").children[0];
	expect(field.focused).toBe(true);
	const button = modal.find("Create note");
	const click = button.listeners.get("click");
	field.value = "Chapter 1";
	field.listeners.get("input")();

	await click();
	expect(closeModal).not.toHaveBeenCalled();
	expect(modal.find("Note saved at " + note.path + ".")).toBeDefined();
	expect(button.text).toBe("Open saved note");
	expect(field.disabled).toBe(true);
	expect(openStudyNote).toHaveBeenNthCalledWith(1, note, book, undefined);
	await click();
	expect(openStudyNote).toHaveBeenNthCalledWith(2, note, undefined, undefined);
	expect(createStudyNote).toHaveBeenCalledExactlyOnceWith(book, "Chapter 1");
	expect(closeModal).toHaveBeenCalledOnce();
});

it("returns keyboard focus from the study-note dialog to its card action", async () => {
	focusState.activeElement = undefined;
	closeModal.mockClear();
	const book: Book = { ...progressBook, id: "book", title: "Keyboard guide", category: "Fiction", availability: "available" };
	const plugin = {
		books: [book], storage: { personals: () => new Map(), progress: () => new Map(), deletedBookIds: () => new Set() },
		origin: "https://books.example.test", pdfPlusStatus: () => "enabled", libraryViewOpened: vi.fn(),
		openBook: vi.fn(), createStudyNote: vi.fn(), openStudyNote: vi.fn(), run: (action: () => Promise<unknown>) => action(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	await view.onOpen();
	const root = view.contentEl as unknown as TestElement;
	const trigger = testElements(root).find(element => element.attrs.get("aria-label") === "Options for Keyboard guide")!;
	tabTo(root, trigger);
	pressKey(trigger, "Enter");
	const createNoteIndex = [...menuElements.keys()].indexOf("Create note");
	for (let index = 0; index < createNoteIndex; index++) pressKey(focusState.activeElement as TestElement, "ArrowDown");
	pressKey(focusState.activeElement as TestElement, "Enter");
	const modal = showModal.mock.lastCall![0] as TestElement;
	const field = testElements(modal).find(element => element.tagName === "INPUT")!;
	expect((focusState.activeElement as TestElement).attrs.get("aria-label")).toBe("Filename");
	pressKey(field, "Escape");
	expect(closeModal).toHaveBeenCalledOnce();
	expect((focusState.activeElement as TestElement).attrs.get("aria-label")).toBe("Options for Keyboard guide");
});

it("keeps focus in the study note opened from the keyboard dialog", async () => {
	focusState.activeElement = undefined;
	closeModal.mockClear();
	const book: Book = { ...progressBook, id: "book", title: "Keyboard guide", category: "Fiction", availability: "available" };
	let editor: TestElement | undefined;
	const plugin = {
		books: [book], storage: { personals: () => new Map(), progress: () => new Map(), deletedBookIds: () => new Set() },
		origin: "https://books.example.test", pdfPlusStatus: () => "enabled", libraryViewOpened: vi.fn(),
		openBook: vi.fn(), createStudyNote: vi.fn().mockResolvedValue({ path: "Study/Keyboard guide.md" }),
		openStudyNote: vi.fn(async () => editor!.focus()), run: (action: () => Promise<unknown>) => action(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	await view.onOpen();
	const root = view.contentEl as unknown as TestElement;
	editor = view.contentEl.createEl("button") as unknown as TestElement;
	const trigger = testElements(root).find(element => element.attrs.get("aria-label") === "Options for Keyboard guide")!;
	tabTo(root, trigger);
	pressKey(trigger, "Enter");
	const createNoteIndex = [...menuElements.keys()].indexOf("Create note");
	for (let index = 0; index < createNoteIndex; index++) pressKey(focusState.activeElement as TestElement, "ArrowDown");
	pressKey(focusState.activeElement as TestElement, "Enter");
	const modal = showModal.mock.lastCall![0] as TestElement;
	const field = testElements(modal).find(element => element.tagName === "INPUT")!;
	typeKeys(field, "Chapter 1");
	pressKey(field, "Enter");
	await vi.waitFor(() => expect(closeModal).toHaveBeenCalled());
	expect(plugin.createStudyNote).toHaveBeenCalledWith(book, "Chapter 1");
	expect(focusState.activeElement).toBe(editor);
});

const progressBook: Book = {
	id: "12345678-1234-1234-1234-123456789abc", title: "Test book", category: "Test", format: "pdf",
	readUrl: "https://library.example/file", availability: "available", pageCount: 10,
	sizeBytes: 10, etag: "tag", lastModified: "2026-01-01T00:00:00Z",
};
const checkpoint = (day: number, page: number, completed = false): Progress => ({
	id: "entry-" + day, bookId: progressBook.id, page, completed,
	deviceId: "device", updatedAt: new Date(Date.UTC(2026, 0, day)).toISOString(), parents: [],
});

function progressView(initial: Progress[]) {
	const progress = new Map([[progressBook.id, initial]]);
	const record = vi.fn();
	const plugin = {
		books: [progressBook], record, appearance: { layout: "grid" },
		storage: { personals: () => new Map(), progress: () => progress,
			deletedBookIds: () => new Set(), studyNotes: () => [] },
		pdfPlusStatus: () => "enabled", libraryViewOpened: vi.fn(),
		run: (action: () => Promise<unknown>) => action(),
	} as unknown as LibraryPlugin;
	const view = new LibraryView({} as ConstructorParameters<typeof LibraryView>[0], plugin);
	return { view, plugin, progress, record };
}

it.each([
	{ entries: [], card: "Not started", details: "Open book" },
	{ entries: [checkpoint(1, 5)], card: "Page 5", details: "Current page: 5" },
	{ entries: [checkpoint(1, 10, true)], card: "Finished", details: "Current page: 10" },
	{ entries: [checkpoint(1, 5), checkpoint(2, 7)], card: "Conflicting reading progress", details: "Resolve progress" },
])("uses the same progress state in the grid, list, and details for $card", async ({ entries, card, details }) => {
	const { view, plugin } = progressView(entries);
	const content = view.contentEl as unknown as { find(text: string): unknown };
	await view.onOpen();
	expect(content.find(card)).toBeDefined();
	plugin.appearance.layout = "list";
	await view.render();
	expect(content.find(card)).toBeDefined();
	(view as unknown as { renderDetails(element: HTMLElement, book: Book, close: () => void): void })
		.renderDetails(view.contentEl, progressBook, vi.fn());
	expect(content.find(details)).toBeDefined();
});

it("keeps dialog parents stable and rereads progress before a reset", async () => {
	const initial = checkpoint(1, 4);
	const newHead = checkpoint(2, 7);
	const agreeing = checkpoint(3, 4);
	const { view, progress, record } = progressView([initial]);
	const actions = view as unknown as { resetProgressDialog(book: Book, progress: Progress): void };
	await view.onOpen();
	// Saving an existing form leaves an update that arrived later as a separate branch.
	view.showBookProgress(progressBook);
	const form = showModal.mock.lastCall![0];
	progress.set(progressBook.id, [initial, newHead]);
	await form.find("Save progress").listeners.get("click")();
	expect(record).toHaveBeenLastCalledWith(progressBook, 4, false, [initial]);
	record.mockClear();

	// Reset reads the latest heads and requires an explicit selection when they differ.
	actions.resetProgressDialog(progressBook, initial);
	await showModal.mock.lastCall![0].find("Reset progress").listeners.get("click")();
	expect(record).not.toHaveBeenCalled();
	const conflict = showModal.mock.lastCall![0];
	const option = conflict.children.find((child: { text: string }) => child.text.startsWith("Page 7"));
	await option.listeners.get("click")();
	expect(record).toHaveBeenLastCalledWith(progressBook, 7, false, [newHead, initial]);

	progress.set(progressBook.id, [initial]);
	actions.resetProgressDialog(progressBook, initial);
	await showModal.mock.lastCall![0].find("Reset progress").listeners.get("click")();
	expect(record).toHaveBeenLastCalledWith(progressBook, 1, false, [initial]);

	// Agreeing heads have no conflict but must both be parents of a new completion.
	progress.set(progressBook.id, [initial, agreeing]);
	await (view as unknown as { markFinished(book: Book): Promise<void> }).markFinished(progressBook);
	expect(record).toHaveBeenLastCalledWith(progressBook, 4, true, [agreeing, initial]);
});

