import { Modal, Platform, Setting, TFile, setIcon } from "obsidian";
import type LibraryPlugin from "./main";
import { Book, Progress, readingProgress } from "./model";

type ProgressState = ReturnType<typeof readingProgress>;

export interface LibraryDialogContext {
	readonly plugin: LibraryPlugin;
	readonly title: (book: Book) => string;
	readonly progressFor: (book: Book) => ProgressState;
	readonly showBookProgress: (book: Book) => void;
}

/** Dialogs for actions initiated from a library book or its details. */
export class LibraryDialogs {
	constructor(private readonly context: LibraryDialogContext) {}

	private get plugin(): LibraryPlugin { return this.context.plugin; }

	private readProgress(book: Book): ProgressState {
		return readingProgress(this.plugin.storage.progress().get(book.id) ?? [], book.pageCount);
	}

	private button(parent: HTMLElement, text: string, action: () => void | Promise<void>): HTMLButtonElement {
		const button = parent.createEl("button", { text });
		button.addEventListener("click", () => void this.plugin.run(async () => action()));
		return button;
	}

	restore(book: Book): void {
		const modal = new Modal(this.plugin.app);
		modal.setTitle("Restore book?");
		modal.contentEl.createEl("p", { text: "Rescan the library source now. If the same book is found, it returns to All books with its reading data and notes." });
		modal.contentEl.createEl("p", { text: "If the file is still absent, it remains here and the recovery window continues when scans are available." });
		new Setting(modal.contentEl)
			.addButton(button => button.setButtonText("Cancel").onClick(() => modal.close()))
			.addButton(button => button.setButtonText("Restore and check").setCta().onClick(async () => {
				button.setDisabled(true);
				await this.plugin.run(async () => { await this.plugin.refresh(); modal.close(); });
				button.setDisabled(false);
			}));
		modal.open();
	}

	removeMissing(book: Book): void {
		const modal = new Modal(this.plugin.app);
		modal.setTitle("Remove permanently?");
		modal.contentEl.createEl("p", { text: this.context.title(book) + " will be removed from the library catalog now. The original PDF, notes, personal metadata, and reading history are kept." });
		new Setting(modal.contentEl)
			.addButton(button => button.setButtonText("Cancel").onClick(() => modal.close()))
			.addButton(button => button.setButtonText("Remove permanently").setWarning().onClick(async () => {
				button.setDisabled(true);
				await this.plugin.run(async () => { await this.plugin.removeMissingBook(book); modal.close(); });
				button.setDisabled(false);
			}));
		modal.open();
	}

	resetProgress(book: Book, progress: Progress): void {
		const modal = new Modal(this.plugin.app);
		modal.setTitle("Reset reading progress?");
		modal.contentEl.createEl("p", { text: this.context.title(book) + " will return to page 1." });
		new Setting(modal.contentEl)
			.addButton(button => button.setButtonText("Cancel").onClick(() => modal.close()))
			.addButton(button => button.setButtonText("Reset progress").setWarning().onClick(async () => {
				button.setDisabled(true);
				await this.plugin.run(async () => {
					const { heads } = this.readProgress(book);
					if (heads.length !== 1 || heads[0].id !== progress.id) {
						modal.close();
						this.context.showBookProgress(book);
						return;
					}
					await this.plugin.record(book, 1, false, heads);
					modal.close();
				});
				button.setDisabled(false);
			}));
		modal.open();
	}

	delete(book: Book): void {
		const modal = new Modal(this.plugin.app);
		modal.setTitle("Delete from library?");
		modal.contentEl.createEl("p", { text: "Hide â€œ" + this.context.title(book) + "â€ from your library and remove its library PDF reference. The original PDF, notes, and reading progress are kept." });
		new Setting(modal.contentEl)
			.addButton(button => button.setButtonText("Cancel").onClick(() => modal.close()))
			.addButton(button => button.setButtonText("Delete from library").setWarning().onClick(async () => {
				button.setDisabled(true);
				await this.plugin.run(async () => { await this.plugin.deleteFromLibrary(book); modal.close(); });
				button.setDisabled(false);
			}));
		modal.open();
	}

	folder(book: Book, currentPath: string): void {
		const modal = new Modal(this.plugin.app);
		modal.setTitle("Book study folder");
		let path = currentPath;
		new Setting(modal.contentEl).setName("Vault folder")
			.setDesc("Creates Files for the PDF reference and Notes for the book record and new study notes.")
			.addText(text => text.setValue(path).setPlaceholder("Studies/Software Engineering/Book")
				.onChange(value => { path = value; }));
		new Setting(modal.contentEl).addButton(button => button.setButtonText("Link folder").setCta().onClick(async () => {
			button.setDisabled(true);
			await this.plugin.run(async () => { await this.plugin.linkFolder(book, path); modal.close(); });
			button.setDisabled(false);
		}));
		modal.open();
	}

	cover(book: Book, currentPage: number | undefined): void {
		const modal = new Modal(this.plugin.app);
		modal.setTitle("Cover page");
		let value = String(currentPage ?? 1);
		new Setting(modal.contentEl).setName("PDF page")
			.setDesc("Use 1 to return to the first page. A custom cover image on the server takes priority.")
			.addText(text => {
				text.inputEl.type = "number";
				text.inputEl.min = "1";
				text.inputEl.max = String(book.pageCount);
				text.setValue(value).onChange(next => { value = next; });
			});
		new Setting(modal.contentEl).addButton(button => button.setButtonText("Save cover").setCta().onClick(async () => {
			button.setDisabled(true);
			await this.plugin.run(async () => {
				const coverPage = Number(value);
				if (!Number.isSafeInteger(coverPage) || coverPage < 1 || coverPage > (book.pageCount ?? 0)) throw new Error("Enter a page between 1 and " + book.pageCount + ".");
				await this.plugin.personalize(book, { coverPage: coverPage > 1 ? coverPage : undefined });
				modal.close();
			});
			button.setDisabled(false);
		}));
		modal.open();
	}

	studyNote(book: Book, returnFocus?: HTMLElement): void {
		const modal = new Modal(this.plugin.app);
		let focusTransferred = false;
		if (returnFocus) {
			const onClose = modal.onClose.bind(modal);
			modal.onClose = () => { onClose(); if (!focusTransferred) returnFocus.focus(); };
		}
		modal.setTitle("New note");
		let name = "";
		const canSplit = !Platform.isMobile && book.availability === "available";
		const actionLabel = canSplit ? "Create and study" : "Create note";
		const creatingLabel = canSplit ? "Creating and openingâ€¦" : "Creating noteâ€¦";
		let saved: TFile | undefined;
		let pending = false;
		let field!: HTMLInputElement;
		let submit!: HTMLButtonElement;
		const status = modal.contentEl.createDiv({ cls: "ol-study-note-status", attr: { role: "status" } });
		const create = async () => {
			if (pending) return;
			pending = true;
			field.disabled = true;
			const openingOnly = saved !== undefined;
			const waitingLabel = openingOnly ? "Opening note?" : creatingLabel;
			submit.disabled = true;
			submit.empty();
			setIcon(submit.createSpan({ cls: "ol-study-note-spinner", attr: { "aria-hidden": "true" } }), "loader-circle");
			submit.createSpan({ text: waitingLabel });
			status.setText(waitingLabel);
			try {
				await this.plugin.run(async () => {
					saved ??= await this.plugin.createStudyNote(book, name);
					await this.plugin.openStudyNote(saved!, openingOnly ? undefined : book, this.context.progressFor(book).current?.page);
					focusTransferred = true;
					modal.close();
				});
			} finally {
				pending = false;
				field.disabled = saved !== undefined;
				submit.disabled = false;
				submit.setText(saved ? "Open saved note" : actionLabel);
				status.setText(saved ? "Note saved at " + saved.path + "." : "");
			}
		};
		new Setting(modal.contentEl).setName("Filename").addText(text => {
			field = text.inputEl;
			field.setAttribute("aria-label", "Filename");
			text.setPlaceholder("Chapter 1").onChange(value => { name = value; });
			field.addEventListener("keydown", event => { if (event.key !== "Enter" || event.isComposing) return; event.preventDefault(); void create(); });
		});
		new Setting(modal.contentEl).addButton(button => { submit = button.buttonEl; button.setButtonText(actionLabel).setCta().onClick(create); });
		modal.open();
		field.focus();
	}

	showBookProgress(book: Book): void {
		const modal = new Modal(this.plugin.app);
		modal.setTitle("Reading progress for " + this.context.title(book));
		const { heads, conflict, current } = this.readProgress(book);
		if (conflict) {
			modal.contentEl.createEl("p", { text: "Choose which reading update to keep." });
			for (const head of heads) this.button(modal.contentEl, "Page " + head.page + (head.completed ? " Â· Completed" : "") + " Â· " + head.deviceId.slice(0, 8) + " Â· " + new Date(head.updatedAt).toLocaleString(), async () => {
				await this.plugin.record(book, head.page, head.completed, heads);
				modal.close();
			});
		} else {
			let value = String(current?.page ?? 1);
			let complete = current?.completed ?? false;
			if (current) modal.contentEl.createEl("p", { text: "Last confirmed on " + new Date(current.updatedAt).toLocaleString() });
			new Setting(modal.contentEl).setName("Last confirmed page").addText(text => {
				text.inputEl.type = "number";
				text.setValue(value).onChange(next => { value = next; });
			});
			new Setting(modal.contentEl).setName("Completed").addToggle(toggle => toggle.setValue(complete).onChange(next => { complete = next; }));
			new Setting(modal.contentEl).addButton(button => button.setButtonText("Save progress").setCta().onClick(async () => {
				button.setDisabled(true);
				await this.plugin.run(async () => { await this.plugin.record(book, Number(value), complete, heads); modal.close(); });
				button.setDisabled(false);
			}));
		}
		modal.open();
	}
}
