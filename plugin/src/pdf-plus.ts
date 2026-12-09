export interface PDFViewer {
	currentPageNumber: number;
	pdfDocument?: object;
}

export interface PDFPageObservation {
	viewer: PDFViewer;
	document: object;
	page: number;
}

interface PDFPlusLibrary {
	getPDFView?(activeOnly: boolean): { file?: { path: string } } | null;
	getPDFViewer?(activeOnly: boolean): PDFViewer | undefined;
}

/** Reads the active PDF++ viewer without exposing the host integration to the application. */
export class PDFPlusAdapter {
	constructor(private readonly readLibrary: () => PDFPlusLibrary | undefined = () =>
		(window as Window & { pdfPlus?: { lib?: PDFPlusLibrary } }).pdfPlus?.lib) {}

	observe(path: string): PDFPageObservation | undefined {
		const library = this.readLibrary();
		if (library?.getPDFView?.(true)?.file?.path !== path) return;
		const viewer = library.getPDFViewer?.(true);
		const page = viewer?.currentPageNumber;
		const document = viewer?.pdfDocument;
		if (!viewer || !document || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) return;
		return { viewer, document, page };
	}
}
