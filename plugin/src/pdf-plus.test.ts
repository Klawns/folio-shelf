import { describe, expect, it } from "vitest";
import { PDFPlusAdapter, PDFViewer } from "./pdf-plus";

describe("PDF++ adapter", () => {
	it("observes only the active PDF and validates the page", () => {
		const viewer: PDFViewer = { currentPageNumber: 4, pdfDocument: {} };
		const adapter = new PDFPlusAdapter(() => ({
			getPDFView: () => ({ file: { path: "Books/a.pdf" } }),
			getPDFViewer: () => viewer,
		}));

		expect(adapter.observe("Books/other.pdf")).toBeUndefined();
		expect(adapter.observe("Books/a.pdf")).toEqual({ viewer, document: viewer.pdfDocument, page: 4 });
	});

	it("ignores incomplete PDF++ state", () => {
		const adapter = new PDFPlusAdapter(() => ({
			getPDFView: () => ({ file: { path: "Books/a.pdf" } }),
			getPDFViewer: () => ({ currentPageNumber: 0 }),
		}));

		expect(adapter.observe("Books/a.pdf")).toBeUndefined();
	});
});
