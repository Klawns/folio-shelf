import { App, TFile } from "obsidian";
import { Book, bookFileName } from "./model";

const markdownExtension = ".md";
const notesFolderName = "Notes";
const bookRecordLabel = "Book record";
const noteSeparator = " · ";

interface StudyNoteDependencies {
	app: App;
	ensureFolder: (path: string) => Promise<void>;
	findBookRecord: (book: Book) => TFile | undefined;
	pdfLink: (book: Book) => string;
	write: <T>(action: () => Promise<T>) => Promise<T>;
}

/** Coordinates study-note operations without owning library state or layout codecs. */
export class StudyNoteOperations {
	constructor(private readonly dependencies: StudyNoteDependencies) {}

	list(book: Book): TFile[] {
		const record = this.dependencies.findBookRecord(book);
		if (!record?.parent) return [];
		const folder = record.parent.name === notesFolderName ? record.parent.path
			: record.parent.isRoot() ? notesFolderName : record.parent.path + "/" + notesFolderName;
		const links = this.dependencies.app.metadataCache.resolvedLinks;
		const notes = this.dependencies.app.vault.getMarkdownFiles().filter(file =>
			file !== record && file.parent?.path === folder && links[file.path]?.[record.path]);
		return [record, ...notes];
	}

	create(book: Book, record: TFile, title: string, templatePath: string): Promise<TFile> {
		return this.dependencies.write(() => this.createInternal(book, record, title, templatePath));
	}

	private async createInternal(book: Book, record: TFile, title: string, templatePath: string): Promise<TFile> {
		const requested = title.trim().replace(new RegExp(`${markdownExtension}$`, "i"), "").trim();
		if (!requested || !record.parent) throw new Error("Enter a note title.");
		const name = bookFileName(requested);
		const template = templatePath ? this.dependencies.app.vault.getAbstractFileByPath(templatePath) : undefined;
		if (templatePath && !(template instanceof TFile)) throw new Error("The study note template was not found in the vault.");
		const body = template instanceof TFile ? await this.dependencies.app.vault.read(template) : "# " + name + "\n";
		const notes = record.parent.name === notesFolderName ? record.parent.path
			: record.parent.isRoot() ? notesFolderName : record.parent.path + "/" + notesFolderName;
		await this.dependencies.ensureFolder(notes);
		const directory = notes + "/";
		const link = this.dependencies.app.fileManager.generateMarkdownLink(record, directory + name + markdownExtension,
			undefined, bookRecordLabel);
		const path = directory + name + markdownExtension;
		if (this.dependencies.app.vault.getAbstractFileByPath(path)) throw new Error("A note with that name already exists in the folder.");
		return this.dependencies.app.vault.create(path, body.trimEnd() + "\n\n"
			+ link + noteSeparator + this.dependencies.pdfLink(book) + "\n");
	}
}
