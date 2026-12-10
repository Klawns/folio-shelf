var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

// local-typescript:src/model.ts
function endpoint(value) {
  const url = new URL(value.trim());
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.href !== url.origin + "/") {
    throw new Error("Enter a private HTTPS origin without a path or credentials.");
  }
  return url.origin;
}
function validateBook(value, origin) {
  if (!value || typeof value !== "object") return false;
  const entry = value;
  return typeof entry.id === "string" && idPattern.test(entry.id) && entry.source === void 0 && typeof entry.title === "string" && typeof entry.category === "string" && (entry.author === void 0 || typeof entry.author === "string") && (entry.coverUrl === void 0 || entry.coverUrl === origin + "/api/v1/books/" + entry.id + "/cover") && (entry.pageCount === void 0 || Number.isSafeInteger(entry.pageCount) && entry.pageCount > 0) && (entry.missingSince === void 0 || entry.availability === "missing" && Number.isFinite(Date.parse(entry.missingSince))) && Number.isSafeInteger(entry.sizeBytes) && entry.sizeBytes >= 0 && typeof entry.etag === "string" && typeof entry.lastModified === "string" && entry.format === "pdf" && (entry.availability === "available" || entry.availability === "missing") && entry.readUrl === origin + "/api/v1/books/" + entry.id + "/file" && new TextEncoder().encode(entry.readUrl).length <= 300;
}
function validBooks(value, origin) {
  return Array.isArray(value) && value.every((book) => validateBook(book, origin)) && new Set(value.map((book) => book.id)).size === value.length;
}
function validProgress(value) {
  if (!value || typeof value !== "object") return false;
  const entry = value;
  return typeof entry.id === "string" && idPattern.test(entry.id) && typeof entry.bookId === "string" && idPattern.test(entry.bookId) && typeof entry.deviceId === "string" && idPattern.test(entry.deviceId) && typeof entry.updatedAt === "string" && Number.isFinite(Date.parse(entry.updatedAt)) && typeof entry.completed === "boolean" && Number.isSafeInteger(entry.page) && entry.page > 0 && Array.isArray(entry.parents) && entry.parents.every((parent) => typeof parent === "string" && idPattern.test(parent) && parent !== entry.id);
}
function progressHeads(entries2) {
  const superseded = new Set(entries2.flatMap((entry) => entry.parents));
  return [...new Map(entries2.map((entry) => [entry.id, entry])).values()].filter((entry) => !superseded.has(entry.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}
function hasConflict(heads) {
  return new Set(heads.map((entry) => entry.page + "/" + entry.completed)).size > 1;
}
function readingProgress(entries2, pageCount) {
  const heads = progressHeads(entries2);
  const conflict2 = hasConflict(heads);
  const current = conflict2 ? void 0 : heads[0];
  const status = current?.completed ? "done" : conflict2 || (current?.page ?? 1) > 1 ? "reading" : "new";
  const lastRead = heads.reduce((latest, head) => head.updatedAt > latest ? head.updatedAt : latest, "");
  const percent = current?.completed ? 100 : current && pageCount ? Math.min(100, Math.round(current.page / pageCount * 100)) : void 0;
  return { heads, conflict: conflict2, current, status, lastRead, percent };
}
function referencePath(id, root = ROOT) {
  return root + "/_refs/" + id + ".pdf";
}
function slug(title) {
  return title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 72) || "book";
}
function isControlCharacter(character) {
  return character.charCodeAt(0) < 32;
}
function studyFolder(input, dataRoot = ROOT) {
  const path = input.trim().replace(/\\/g, "/");
  const normalized = path.toLowerCase();
  if (!path || path.split("/").some((segment) => !segment || segment.startsWith(".") || /[<>:"|?*#[\]]/.test(segment) || Array.from(segment).some(isControlCharacter) || /[. ]$/.test(segment) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment)) || [ROOT, LEGACY_ROOT, dataRoot].some((root) => {
    return ["_state", "_refs"].some((folder) => {
      const reserved = root.toLowerCase() + "/" + folder;
      return normalized === reserved || normalized.startsWith(reserved + "/");
    });
  })) {
    throw new Error("Enter a valid vault-relative folder.");
  }
  return path;
}
function bookFileName(title) {
  const cleanTitle = Array.from(title, (character) => isControlCharacter(character) ? " " : character).join("");
  const name = cleanTitle.replace(/[<>:"/\\|?*#[\]]/g, " ").trim().slice(0, 90).replace(/^[. ]+|[. ]+$/g, "");
  return !name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? "Book " + slug(title) : name;
}
var ROOT, LEGACY_ROOT, idPattern;
var init_model = __esm({
  "local-typescript:src/model.ts"() {
    ROOT = "Library";
    LEGACY_ROOT = "Biblioteca";
    idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  }
});

// local-typescript:src/local.ts
var local_exports = {};
__export(local_exports, {
  LocalLibraryProvider: () => LocalLibraryProvider
});
async function localBookId(deviceId, fileUrl) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceId + "\n" + fileUrl));
  const hex = Array.from(new Uint8Array(digest).slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
function readIdentities(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => !!entry && typeof entry.id === "string" && idPattern.test(entry.id) && typeof entry.fileKey === "string" && typeof entry.url === "string" && Array.isArray(entry.previousUrls) && entry.previousUrls.every((url) => typeof url === "string"));
}
async function identifyPDFs(pdfs, history, deviceId) {
  const records = new Map(history.map((record) => [record.id, record]));
  const byPath = new Map(history.map((record) => [JSON.stringify([record.url, record.fileKey]), record]));
  const byFile = /* @__PURE__ */ new Map();
  const discoveredCounts = /* @__PURE__ */ new Map();
  for (const record of history) {
    const matches = byFile.get(record.fileKey) ?? [];
    matches.push(record);
    byFile.set(record.fileKey, matches);
  }
  for (const { fileKey } of pdfs) discoveredCounts.set(fileKey, (discoveredCounts.get(fileKey) ?? 0) + 1);
  const books = [];
  for (const { fileKey, fileUrl, book } of pdfs) {
    const matches = byFile.get(fileKey);
    const moved = fileKey && discoveredCounts.get(fileKey) === 1 && matches?.length === 1 ? matches[0] : void 0;
    const previous = byPath.get(JSON.stringify([book.readUrl, fileKey])) ?? moved;
    let id = previous?.id ?? await localBookId(deviceId, fileUrl);
    if (!previous && records.has(id)) id = await localBookId(deviceId, fileUrl + "\n" + fileKey);
    const previousUrls = previous && previous.url !== book.readUrl ? [.../* @__PURE__ */ new Set([...previous.previousUrls, previous.url])] : previous?.previousUrls ?? [];
    records.set(id, { id, fileKey, url: book.readUrl, previousUrls });
    books.push({ ...book, id });
  }
  return { books, records };
}
async function scanLocalFolder(input) {
  if (!import_obsidian7.Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const { pathToFileURL } = require("node:url");
  const requested = input.trim();
  if (!path.isAbsolute(requested)) throw new Error("Enter the full path to your PDF folder.");
  const pdfs = [];
  let folder;
  try {
    folder = await fs.realpath(requested);
    const before = await fs.stat(folder, { bigint: true });
    const pending = [{ directory: folder, categories: [] }];
    while (pending.length) {
      const { directory, categories } = pending.pop();
      const entries2 = await fs.readdir(directory, { withFileTypes: true });
      for (const entry of entries2) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          pending.push({ directory: absolute, categories: [...categories, entry.name] });
        } else if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
          const info = await fs.stat(absolute, { bigint: true });
          if (!info.isFile()) throw new Error("A PDF changed during the scan.");
          if (info.size <= 300n && /^(?:https?:\/\/|file:\/\/\/)/.test(await fs.readFile(absolute, "utf8"))) continue;
          const fileUrl = pathToFileURL(absolute).href;
          const readUrl = absolute.startsWith("\\\\") ? "file://///" + absolute.slice(2).split("\\").map(encodeURIComponent).join("/") : fileUrl;
          const fileKey = info.ino && info.birthtimeNs ? [info.dev, info.ino, info.birthtimeNs].join(":") : "";
          pdfs.push({ fileKey, fileUrl, book: {
            source: "local",
            title: entry.name.slice(0, -4),
            category: categories.join(" / ") || "Uncategorized",
            sizeBytes: Number(info.size),
            format: "pdf",
            readUrl,
            availability: "available",
            etag: info.size + "-" + info.mtime.getTime(),
            lastModified: info.mtime.toISOString()
          } });
        }
      }
    }
    const after = await fs.stat(requested, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino) throw new Error("The PDF folder changed during the scan.");
  } catch {
    throw new Error("Could not scan this folder. Check that the folder and its PDFs are accessible.");
  }
  pdfs.sort((a, b) => a.book.readUrl.localeCompare(b.book.readUrl));
  return { folder, pdfs };
}
function localPDFPath(url) {
  const { fileURLToPath } = require("node:url");
  if (!url.startsWith("file://///")) return fileURLToPath(url);
  const parts = url.slice(10).split("/").map(decodeURIComponent);
  if (parts.length < 3 || parts.some((part) => !part || /[\\/\x00]/.test(part) || part === "." || part === "..")) {
    throw new Error("Invalid UNC file URL.");
  }
  return "\\\\" + parts.join("\\");
}
async function checkLocalPDF(url) {
  if (!import_obsidian7.Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
  const { stat } = require("node:fs/promises");
  try {
    const path = localPDFPath(url);
    if ((await stat(path, { bigint: true })).isFile()) return;
  } catch {
  }
  throw new Error("Could not find this PDF. Check the folder and refresh the library.");
}
var import_obsidian7, LocalLibraryProvider;
var init_local = __esm({
  "local-typescript:src/local.ts"() {
    import_obsidian7 = require("obsidian");
    init_model();
    LocalLibraryProvider = class {
      constructor(folder, deviceId, loadIdentities) {
        this.folder = folder;
        this.deviceId = deviceId;
        this.loadIdentities = loadIdentities;
        __publicField(this, "records", /* @__PURE__ */ new Map());
      }
      async readCatalog() {
        const { folder, pdfs } = await scanLocalFolder(this.folder);
        const history = readIdentities(this.loadIdentities?.(folder));
        const { books, records } = await identifyPDFs(pdfs, history, this.deviceId);
        this.records = records;
        return { folder, books, identities: [...records.values()] };
      }
      previousURLs(id) {
        return this.records.get(id)?.previousUrls ?? [];
      }
      async ownsReference(folder, id, url) {
        if (!url.startsWith("file:///") || !/\.pdf$/i.test(url)) return false;
        const path = require("node:path");
        const { pathToFileURL } = require("node:url");
        let absolute;
        try {
          absolute = localPDFPath(url);
        } catch {
          return false;
        }
        const relative = path.relative(folder, absolute);
        return Boolean(relative) && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative) && (id === await localBookId(this.deviceId, pathToFileURL(absolute).href) || this.records.get(id)?.url === url || this.previousURLs(id).includes(url));
      }
      async checkPDF(url) {
        await checkLocalPDF(url);
      }
    };
  }
});

// local-typescript:src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => LibraryPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian8 = require("obsidian");

// local-typescript:src/migration.ts
var import_obsidian3 = require("obsidian");
init_model();

// local-typescript:src/storage.ts
var import_obsidian2 = require("obsidian");
init_model();

// local-typescript:src/study-notes.ts
var import_obsidian = require("obsidian");
init_model();
var markdownExtension = ".md";
var notesFolderName = "Notes";
var bookRecordLabel = "Book record";
var noteSeparator = " \xB7 ";
var StudyNoteOperations = class {
  constructor(dependencies) {
    this.dependencies = dependencies;
  }
  list(book) {
    const record = this.dependencies.findBookRecord(book);
    if (!record?.parent) return [];
    const folder = record.parent.name === notesFolderName ? record.parent.path : record.parent.isRoot() ? notesFolderName : record.parent.path + "/" + notesFolderName;
    const links = this.dependencies.app.metadataCache.resolvedLinks;
    const notes = this.dependencies.app.vault.getMarkdownFiles().filter((file) => file !== record && file.parent?.path === folder && links[file.path]?.[record.path]);
    return [record, ...notes];
  }
  create(book, record, title, templatePath) {
    return this.dependencies.write(() => this.createInternal(book, record, title, templatePath));
  }
  async createInternal(book, record, title, templatePath) {
    const requested = title.trim().replace(new RegExp(`${markdownExtension}$`, "i"), "").trim();
    if (!requested || !record.parent) throw new Error("Enter a note title.");
    const name = bookFileName(requested);
    const template = templatePath ? this.dependencies.app.vault.getAbstractFileByPath(templatePath) : void 0;
    if (templatePath && !(template instanceof import_obsidian.TFile)) throw new Error("The study note template was not found in the vault.");
    const body = template instanceof import_obsidian.TFile ? await this.dependencies.app.vault.read(template) : "# " + name + "\n";
    const notes = record.parent.name === notesFolderName ? record.parent.path : record.parent.isRoot() ? notesFolderName : record.parent.path + "/" + notesFolderName;
    await this.dependencies.ensureFolder(notes);
    const directory = notes + "/";
    const link = this.dependencies.app.fileManager.generateMarkdownLink(
      record,
      directory + name + markdownExtension,
      void 0,
      bookRecordLabel
    );
    const path = directory + name + markdownExtension;
    if (this.dependencies.app.vault.getAbstractFileByPath(path)) throw new Error("A note with that name already exists in the folder.");
    return this.dependencies.app.vault.create(path, body.trimEnd() + "\n\n" + link + noteSeparator + this.dependencies.pdfLink(book) + "\n");
  }
};

// local-typescript:src/storage.ts
var LibraryStorage = class {
  constructor(app, root, legacyLayout) {
    this.app = app;
    __publicField(this, "recordWrites", /* @__PURE__ */ new Map());
    __publicField(this, "pendingNotes", /* @__PURE__ */ new Map());
    __publicField(this, "pendingRefs", /* @__PURE__ */ new Map());
    __publicField(this, "referenceCleanup", Promise.resolve());
    __publicField(this, "statePath");
    __publicField(this, "snapshotPath");
    __publicField(this, "personalPath");
    __publicField(this, "notesPath");
    __publicField(this, "root");
    __publicField(this, "legacy");
    __publicField(this, "paused", false);
    __publicField(this, "writes", /* @__PURE__ */ new Set());
    __publicField(this, "progressPath");
    __publicField(this, "deletedPath");
    __publicField(this, "studyNoteOperations");
    const legacy = legacyLayout ?? (root ? root === LEGACY_ROOT : ["_state", "_refs", "Notas"].some((folder) => app.vault.getAbstractFileByPath(LEGACY_ROOT + "/" + folder) instanceof import_obsidian2.TFolder));
    this.legacy = legacy;
    this.root = root ?? (legacy ? LEGACY_ROOT : ROOT);
    this.statePath = this.root + "/_state";
    this.snapshotPath = this.statePath + (legacy ? "/catalogo.md" : "/catalog.md");
    this.personalPath = this.statePath + (legacy ? "/livros/" : "/books/");
    this.progressPath = this.statePath + (legacy ? "/progresso/" : "/progress/");
    this.deletedPath = this.statePath + "/deleted/";
    const legacyNotesPath = LEGACY_ROOT + "/Notas/";
    const hasLegacyNotes = app.vault.getAbstractFileByPath(legacyNotesPath.slice(0, -1)) instanceof import_obsidian2.TFolder;
    this.notesPath = root === LEGACY_ROOT || legacy && hasLegacyNotes ? legacyNotesPath : this.root + "/Notes/";
    this.studyNoteOperations = new StudyNoteOperations({
      app,
      ensureFolder: (path) => this.ensureFolder(path),
      findBookRecord: (book) => this.findNote(book),
      pdfLink: (book) => this.pdfLink(book),
      write: (action) => this.write(action)
    });
  }
  async pauseWrites() {
    this.paused = true;
    await Promise.allSettled(this.writes);
  }
  resumeWrites() {
    this.paused = false;
  }
  write(action) {
    if (this.paused) return Promise.reject(new Error("Library data migration is pending. Open Data storage in settings."));
    const task = action().finally(() => this.writes.delete(task));
    this.writes.add(task);
    return task;
  }
  referencePath(bookId) {
    return referencePath(bookId, this.root);
  }
  isDeletionMarker(path) {
    return path.startsWith(this.deletedPath) && path.endsWith(".md") && idPattern.test(path.slice(this.deletedPath.length, -3));
  }
  isHidden(id) {
    return this.app.vault.getAbstractFileByPath(this.deletedPath + id + ".md") instanceof import_obsidian2.TFile;
  }
  markdownFilesIn(path) {
    const root = this.app.vault.getAbstractFileByPath(path);
    if (!(root instanceof import_obsidian2.TFolder)) return [];
    const files = [];
    const pending = [root];
    while (pending.length) {
      for (const child of pending.pop().children) {
        if (child instanceof import_obsidian2.TFolder) pending.push(child);
        else if (child instanceof import_obsidian2.TFile && child.extension === "md") files.push(child);
      }
    }
    return files;
  }
  deletedBookIds() {
    return new Set(this.markdownFilesIn(this.deletedPath.slice(0, -1)).filter((file) => file.path === this.deletedPath + file.basename + ".md" && idPattern.test(file.basename)).map((file) => file.basename));
  }
  deleteFromLibrary(book) {
    return this.write(() => this.deleteFromLibraryInternal(book));
  }
  restoreDeletedBook(bookId) {
    return this.write(async () => {
      if (!idPattern.test(bookId)) throw new Error("Invalid book ID.");
      const marker = this.app.vault.getAbstractFileByPath(this.deletedPath + bookId + ".md");
      if (marker instanceof import_obsidian2.TFile) await this.app.fileManager.trashFile(marker);
    });
  }
  async deleteFromLibraryInternal(book) {
    if (!idPattern.test(book.id)) throw new Error("Invalid book ID.");
    await this.ensureFolder(this.deletedPath.slice(0, -1));
    const path = this.deletedPath + book.id + ".md";
    if (!this.isHidden(book.id)) {
      try {
        await this.app.vault.create(path, "---\nbookId: " + book.id + "\n---\n");
      } catch (error) {
        if (!this.isHidden(book.id)) throw error;
      }
    }
    await this.removeReferences((id) => id === book.id && this.isHidden(id), (_, url) => url === book.readUrl);
  }
  reconcileReferences(books, ownsReference) {
    const catalogIds = new Set(books.map((book) => book.id));
    return this.write(() => this.removeReferences((id) => this.isHidden(id) || !catalogIds.has(id), ownsReference));
  }
  reconcileHiddenReferences(books) {
    const urls = new Map(books.map((book) => [book.id, book.readUrl]));
    return this.write(() => this.removeReferences((id) => urls.has(id) && this.isHidden(id), (id, url) => urls.get(id) === url));
  }
  removeReferences(shouldRemove, matches) {
    const cleanup = this.referenceCleanup.then(async () => {
      const pending = [...this.pendingRefs].filter(([path]) => {
        const id = path.slice(path.lastIndexOf("/") + 1, -4);
        return idPattern.test(id) && path === this.referencePath(id) && shouldRemove(id);
      });
      await Promise.allSettled(pending.map(([, task]) => task));
      const folder = this.app.vault.getAbstractFileByPath(this.root + "/_refs");
      if (!(folder instanceof import_obsidian2.TFolder)) return;
      let failed = false;
      for (const file of [...folder.children]) {
        if (!(file instanceof import_obsidian2.TFile) || !idPattern.test(file.basename) || file.path !== this.referencePath(file.basename) || !shouldRemove(file.basename)) continue;
        try {
          await this.pendingRefs.get(file.path)?.catch(() => void 0);
          if (this.app.vault.getAbstractFileByPath(file.path) !== file || file.stat.size > 300) continue;
          const modified = file.stat.mtime;
          const url = new TextDecoder().decode(await this.app.vault.readBinary(file));
          if (await matches(file.basename, url) && shouldRemove(file.basename) && file.stat.mtime === modified && file.path === this.referencePath(file.basename) && this.app.vault.getAbstractFileByPath(file.path) === file) {
            await this.app.fileManager.trashFile(file);
          }
        } catch {
          failed = true;
        }
      }
      if (failed) throw new Error("Could not clean up some PDF references. Refresh the library to retry.");
    });
    this.referenceCleanup = cleanup.catch(() => void 0);
    return cleanup;
  }
  async ensureFolder(path) {
    if (!path || this.app.vault.getAbstractFileByPath(path) instanceof import_obsidian2.TFolder) return;
    await this.ensureFolder(path.slice(0, Math.max(0, path.lastIndexOf("/"))));
    try {
      await this.app.vault.createFolder(path);
    } catch (error) {
      if (!(this.app.vault.getAbstractFileByPath(path) instanceof import_obsidian2.TFolder)) throw error;
    }
  }
  async metadata(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof import_obsidian2.TFile)) return;
    const contents = await this.app.vault.read(file);
    const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(contents);
    if (match) return (0, import_obsidian2.parseYaml)(match[1]);
  }
  async snapshot() {
    const state = await this.metadata(this.snapshotPath);
    if (state?.schema !== 1 || typeof state.origin !== "string" || typeof state.version !== "string" || typeof state.catalog !== "string") return;
    const origin = endpoint(state.origin);
    const books = JSON.parse(state.catalog);
    if (validBooks(books, origin)) return { schema: 1, origin, version: state.version, books };
  }
  async hasRecognizedState() {
    const snapshot = await this.snapshot().catch(() => void 0);
    return !!snapshot || this.progress().size > 0 || [...this.personals().keys()].some((id) => idPattern.test(id));
  }
  saveSnapshot(state) {
    return this.write(() => this.saveSnapshotInternal(state));
  }
  async saveSnapshotInternal(state) {
    const contents = "---\nschema: 1\norigin: " + JSON.stringify(state.origin) + "\nversion: " + JSON.stringify(state.version) + "\ncatalog: " + JSON.stringify(JSON.stringify(state.books)) + "\n---\n";
    await this.ensureFolder(this.snapshotPath.slice(0, this.snapshotPath.lastIndexOf("/")));
    const existing = this.app.vault.getAbstractFileByPath(this.snapshotPath);
    if (existing instanceof import_obsidian2.TFile) {
      await this.app.vault.process(existing, (current) => current === contents ? current : contents);
    } else {
      try {
        await this.app.vault.create(this.snapshotPath, contents);
      } catch (error) {
        const synced = this.app.vault.getAbstractFileByPath(this.snapshotPath);
        if (!(synced instanceof import_obsidian2.TFile)) throw error;
      }
    }
  }
  personals() {
    const result = /* @__PURE__ */ new Map();
    for (const file of this.markdownFilesIn(this.personalPath.slice(0, -1))) {
      if (!file.path.startsWith(this.personalPath)) continue;
      const data = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (data?.bookId !== file.basename) continue;
      result.set(file.basename, {
        customTitle: typeof data.customTitle === "string" ? data.customTitle : void 0,
        customCategory: typeof data.customCategory === "string" ? data.customCategory : void 0,
        folder: typeof data.folder === "string" ? data.folder : void 0,
        fileName: typeof data.fileName === "string" ? data.fileName : void 0,
        organized: data.organized === true,
        favorite: data.favorite === true,
        coverPage: Number.isSafeInteger(data.coverPage) && data.coverPage > 1 ? data.coverPage : void 0
      });
    }
    return result;
  }
  savePersonal(book, values) {
    return this.write(() => this.savePersonalInternal(book, values));
  }
  async savePersonalInternal(book, values) {
    await this.ensureFolder(this.personalPath.slice(0, -1));
    const path = this.personalPath + book.id + ".md";
    let file = this.app.vault.getAbstractFileByPath(path);
    if (!file) {
      try {
        file = await this.app.vault.create(path, "---\nbookId: " + book.id + "\n---\n");
      } catch (error) {
        file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof import_obsidian2.TFile)) throw error;
      }
    }
    if (!(file instanceof import_obsidian2.TFile)) throw new Error("The metadata path is occupied.");
    await this.app.fileManager.processFrontMatter(file, (data) => {
      data.bookId = book.id;
      for (const [key, value] of Object.entries(values)) data[key] = value || null;
    });
  }
  progress() {
    const result = /* @__PURE__ */ new Map();
    for (const file of this.markdownFilesIn(this.progressPath.slice(0, -1))) {
      if (!file.path.startsWith(this.progressPath)) continue;
      const data = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (!validProgress(data) || file.path !== this.progressPath + data.bookId + "/" + data.id + ".md") continue;
      const entries2 = result.get(data.bookId) ?? [];
      entries2.push(data);
      result.set(data.bookId, entries2);
    }
    return result;
  }
  saveProgress(entry) {
    return this.write(() => this.saveProgressInternal(entry));
  }
  async saveProgressInternal(entry) {
    const folder = this.progressPath + entry.bookId;
    await this.ensureFolder(folder);
    const fields = Object.entries({ schema: 1, ...entry });
    await this.app.vault.create(
      folder + "/" + entry.id + ".md",
      "---\n" + fields.map(([key, value]) => key + ": " + JSON.stringify(value)).join("\n") + "\n---\n"
    );
  }
  ensureReference(book, path = this.referencePath(book.id)) {
    return this.write(() => this.ensureReferenceInternal(book, path));
  }
  retargetLocalReferences(books, previousURLs) {
    return this.write(async () => {
      const personals = this.personals();
      let failed = false;
      for (const book of books) {
        const previous = previousURLs(book.id);
        if (book.source !== "local" || !previous.length || !this.canReference(book)) continue;
        const paths = [this.referencePath(book.id), this.folderReference(personals.get(book.id))];
        for (const path of paths) {
          if (!path) continue;
          try {
            await this.pendingRefs.get(path);
            const file = this.app.vault.getAbstractFileByPath(path);
            if (!(file instanceof import_obsidian2.TFile) || file.stat.size > 300) continue;
            await this.ensureReferenceInternal(book, path, previous, file);
          } catch {
            failed = true;
          }
        }
      }
      if (failed) throw new Error("Could not update some moved PDF references.");
    });
  }
  canReference(book) {
    return !this.isHidden(book.id) && book.availability !== "missing";
  }
  ensureReferenceInternal(book, path = this.referencePath(book.id), previous = [], existing) {
    if (!this.canReference(book)) {
      return Promise.reject(new Error("This book is no longer available in the library."));
    }
    const pending = this.pendingRefs.get(path);
    if (pending) return pending;
    const task = this.writeReference(book, path, previous, existing).finally(() => this.pendingRefs.delete(path));
    this.pendingRefs.set(path, task);
    return task;
  }
  async writeReference(book, path, previous, existing) {
    const contents = new TextEncoder().encode(book.readUrl);
    if (book.source === "local" && (!book.readUrl.startsWith("file:///") || contents.length > 300)) {
      throw new Error("PDF++ cannot open this file path. Use a shorter path on a local or mapped drive.");
    }
    await this.ensureFolder(path.slice(0, path.lastIndexOf("/")));
    let file = this.app.vault.getAbstractFileByPath(path);
    if (existing && existing !== file) return existing;
    if (!file) {
      try {
        return await this.app.vault.createBinary(path, contents.buffer);
      } catch (error) {
        file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof import_obsidian2.TFile)) throw error;
      }
    }
    if (!(file instanceof import_obsidian2.TFile) || file.stat.size > 300) {
      throw new Error("Another file occupies the reference path.");
    }
    const modified = file.stat.mtime;
    const old = new TextDecoder().decode(await this.app.vault.readBinary(file));
    if (existing) {
      if (old !== book.readUrl && previous.includes(old) && this.canReference(book) && file.stat.mtime === modified && this.app.vault.getAbstractFileByPath(path) === file) {
        await this.app.vault.modifyBinary(file, contents.buffer);
      }
      return file;
    }
    if (old !== book.readUrl) {
      let oldOrigin;
      try {
        oldOrigin = new URL(old).origin;
      } catch {
        throw new Error("The existing file is not a library reference.");
      }
      if (old !== oldOrigin + "/api/v1/books/" + book.id + "/file" || !old.startsWith("https://")) {
        throw new Error("The existing file is not a library reference.");
      }
      await this.app.vault.modifyBinary(file, contents.buffer);
    }
    return file;
  }
  note(book, root) {
    return this.write(() => this.noteInternal(book, root));
  }
  noteInternal(book, root) {
    const pending = this.pendingNotes.get(book.id);
    if (pending) return pending;
    const task = this.writeBookRecord(book.id, () => this.findOrCreateNote(book, root)).finally(() => this.pendingNotes.delete(book.id));
    this.pendingNotes.set(book.id, task);
    return task;
  }
  studyNotes(book) {
    return this.studyNoteOperations.list(book);
  }
  findNote(book) {
    const files = this.app.vault.getMarkdownFiles().filter((file) => !file.path.startsWith(this.statePath + "/"));
    return files.find((file) => {
      const data = this.app.metadataCache.getFileCache(file)?.frontmatter;
      return this.isBookRecord(data, book, file.path) || data?.bookId === book.id && data?.refPath === this.referencePath(book.id);
    }) ?? files.find((file) => file.path.startsWith(this.notesPath) && file.basename.endsWith("-" + book.id));
  }
  isBookRecord(data, book, source) {
    if (typeof data?.Title !== "string" && typeof data?.Livro !== "string" || typeof data?.PDF !== "string") return false;
    const target = /^\[\[([^#|\]]+)/.exec(data.PDF)?.[1];
    const reference = this.referencePath(book.id);
    return target === reference || !!target && this.app.metadataCache.getFirstLinkpathDest?.(target, source)?.path === reference;
  }
  pdfLink(book) {
    return "[[" + this.referencePath(book.id) + "|Open book]]";
  }
  folderReference(values) {
    const { folder, fileName } = values ?? {};
    if (!folder || !fileName || bookFileName(fileName) !== fileName) return;
    try {
      return studyFolder(folder, this.root) + (values?.organized ? "/Files/" : "/") + fileName + ".pdf";
    } catch {
      return;
    }
  }
  writeBookRecord(id, action) {
    const previous = this.recordWrites.get(id);
    const task = (previous ? previous.catch(() => void 0).then(action) : action()).finally(() => {
      if (this.recordWrites.get(id) === task) this.recordWrites.delete(id);
    });
    this.recordWrites.set(id, task);
    return task;
  }
  linkFolder(book, input) {
    return this.write(() => this.writeBookRecord(book.id, () => this.linkFolderInternal(book, input)));
  }
  async linkFolderInternal(book, input) {
    const folder = studyFolder(input, this.root);
    if (this.canReference(book)) await this.ensureReferenceInternal(book);
    const values = this.personals().get(book.id);
    let fileName = values?.fileName ?? bookFileName(values?.customTitle ?? book.title);
    const previousReference = this.folderReference(values);
    const files = folder + "/Files";
    const notes = folder + "/Notes";
    const existing = this.findNote(book) ?? await this.recordInFolder(book, notes, fileName) ?? await this.movedRecordInFolder(book, notes) ?? (values?.organized ? await this.recordInFolder(book, values.folder + "/Notes", fileName) : void 0) ?? (values?.folder ? await this.recordInFolder(book, values.folder, fileName) : void 0);
    await this.ensureFolder(folder);
    const occupied = this.app.vault.getAbstractFileByPath(files + "/" + fileName + ".pdf");
    const alreadyLinked = occupied instanceof import_obsidian2.TFile && occupied.stat.size <= 300 && new TextDecoder().decode(await this.app.vault.readBinary(occupied)) === book.readUrl;
    if (occupied && !alreadyLinked && this.folderReference(values) !== occupied.path) {
      fileName = bookFileName(fileName.slice(0, 72) + " (" + book.id.slice(0, 8) + ")");
    }
    const targetReference = files + "/" + fileName + ".pdf";
    await this.ensureFolder(notes);
    let noteTarget;
    if (existing && existing.path !== notes + "/" + existing.name) {
      noteTarget = notes + "/" + existing.name;
      if (this.app.vault.getAbstractFileByPath(noteTarget)) {
        noteTarget = notes + "/Book record - " + fileName + " (" + book.id.slice(0, 8) + ").md";
      }
      if (this.app.vault.getAbstractFileByPath(noteTarget)) throw new Error("A note with that name already exists in the folder.");
    }
    const old = previousReference ? this.app.vault.getAbstractFileByPath(previousReference) : void 0;
    if (values?.folder === folder && !values.organized && old instanceof import_obsidian2.TFile && old.stat.size <= 300 && !this.app.vault.getAbstractFileByPath(targetReference) && new TextDecoder().decode(await this.app.vault.readBinary(old)) === book.readUrl) {
      await this.ensureFolder(files);
      await this.app.fileManager.renameFile(old, targetReference);
    }
    if (this.canReference(book)) await this.ensureReferenceInternal(book, targetReference);
    if (existing && noteTarget) await this.app.fileManager.renameFile(existing, noteTarget);
    const note = existing ?? await this.createNote(book, notes, fileName);
    await this.savePersonalInternal(book, { folder, fileName, organized: true });
    return note;
  }
  async noteAt(path, book) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof import_obsidian2.TFile)) return;
    const data = await this.metadata(path);
    if (this.isBookRecord(data, book, path) || data?.bookId === book.id && data?.refPath === this.referencePath(book.id)) return file;
  }
  async movedRecordInFolder(book, folder) {
    const directory = this.app.vault.getAbstractFileByPath(folder);
    if (!(directory instanceof import_obsidian2.TFolder)) return;
    let found;
    for (const file of directory.children) {
      if (!(file instanceof import_obsidian2.TFile) || !file.path.endsWith(".md")) continue;
      const record = await this.noteAt(file.path, book);
      if (!record) continue;
      if (found) throw new Error("More than one book record was found in the destination folder.");
      found = record;
    }
    return found;
  }
  async recordInFolder(book, folder, fileName) {
    const prefix = folder + "/Book record - " + fileName;
    const suffix = " (" + book.id.slice(0, 8) + ").md";
    return await this.noteAt(prefix + ".md", book) ?? await this.noteAt(prefix + suffix, book) ?? await this.noteAt(folder + "/" + fileName + ".md", book) ?? await this.noteAt(folder + "/" + fileName + " - Book record" + suffix, book);
  }
  async findOrCreateNote(book, root) {
    if (this.canReference(book)) await this.ensureReferenceInternal(book);
    const existing = this.findNote(book);
    const values = this.personals().get(book.id);
    const linked = this.folderReference(values);
    if (linked && this.canReference(book)) await this.ensureReferenceInternal(book, linked);
    if (existing) return existing;
    if (values?.folder && linked) return this.createNote(book, values.folder + (values.organized ? "/Notes" : ""), values.fileName);
    const fileName = bookFileName(values?.customTitle ?? book.title);
    const folder = studyFolder(root, this.root) + "/" + fileName + " (" + book.id.slice(0, 8) + ")";
    return this.linkFolderInternal(book, folder);
  }
  async createNote(book, folder, fileName) {
    await this.ensureFolder(folder);
    const existing = await this.recordInFolder(book, folder, fileName);
    if (existing) return existing;
    const basePath = folder + "/Book record - " + fileName;
    let path = basePath + ".md";
    const link = this.pdfLink(book);
    if (this.app.vault.getAbstractFileByPath(path)) {
      path = basePath + " (" + book.id.slice(0, 8) + ").md";
    }
    const fields = { Title: book.title, Author: book.author ?? null, Category: book.category, Status: "Not started", PDF: link };
    const header = Object.entries(fields).map(([key, value]) => key + ": " + JSON.stringify(value)).join("\n");
    try {
      return await this.app.vault.create(path, "---\n" + header + "\n---\n");
    } catch (error) {
      const synced = await this.noteAt(path, book);
      if (synced) return synced;
      throw error;
    }
  }
  createStudyNote(book, ficha, title, templatePath) {
    return this.studyNoteOperations.create(book, ficha, title, templatePath);
  }
};

// local-typescript:src/migration.ts
var migrationKey = "obsidian-library-data-migration";
var folders = ["_state", "_refs"];
function isMove(value) {
  return !!value && typeof value === "object" && ["absent", "pending", "moving", "done"].includes(value.phase) && Array.isArray(value.entries) && value.entries.every((entry) => typeof entry === "string");
}
function isDataMigration(value) {
  if (!value || typeof value !== "object") return false;
  const migration = value;
  return typeof migration.from === "string" && typeof migration.to === "string" && typeof migration.legacy === "boolean" && folders.every((folder) => isMove(migration.moves?.[folder]));
}
function pendingMigration(app) {
  const value = app.loadLocalStorage(migrationKey);
  return isDataMigration(value) ? value : void 0;
}
function conflict(path) {
  return new Error("Resolve the library data conflict at " + path + " and try again.");
}
function entries(folder, root = folder.path) {
  return folder.children.flatMap((child) => [
    child.path.slice(root.length + 1) + (child instanceof import_obsidian3.TFolder ? "/" : ""),
    ...child instanceof import_obsidian3.TFolder ? entries(child, root) : []
  ]).sort();
}
async function planMigration(storage, app, input) {
  const to = studyFolder(input, storage.root);
  if (to === storage.root) return;
  if (to.toLowerCase() === storage.root.toLowerCase()) throw conflict(to);
  const moves = {};
  let occupied;
  for (const name of folders) {
    const destination = to + "/" + name;
    if (await app.vault.adapter.exists(destination, false)) {
      if (!(app.vault.getAbstractFileByPath(destination) instanceof import_obsidian3.TFolder)) throw conflict(destination);
      occupied ?? (occupied = destination);
    }
    const source = storage.root + "/" + name;
    const file = app.vault.getAbstractFileByPath(source);
    if (!(file instanceof import_obsidian3.TFolder) && (file || await app.vault.adapter.exists(source, false))) throw conflict(source);
    moves[name] = file instanceof import_obsidian3.TFolder ? { phase: "pending", entries: entries(file) } : { phase: "absent", entries: [] };
  }
  for (let path = to; path; path = path.slice(0, Math.max(0, path.lastIndexOf("/")))) {
    if (!(app.vault.getAbstractFileByPath(path) instanceof import_obsidian3.TFolder) && await app.vault.adapter.exists(path, false)) {
      throw conflict(path);
    }
  }
  if (occupied) {
    const current = new LibraryStorage(app, to, false);
    const legacy = new LibraryStorage(app, to, true);
    const currentData = await current.hasRecognizedState();
    const legacyData = await legacy.hasRecognizedState();
    if (currentData === legacyData) throw conflict(occupied);
    return {
      storage: currentData ? current : legacy,
      sourceHasData: Object.values(moves).some((move) => move.entries.some((entry) => !entry.endsWith("/")))
    };
  }
  return { from: storage.root, to, legacy: storage.legacy, moves };
}
function saveMigration(app, move) {
  app.saveLocalStorage(migrationKey, move);
}
async function completeMigration(app, storage, migration, persist) {
  await moveLibraryData(app, storage, migration);
  const destination = new LibraryStorage(app, migration.to, migration.legacy);
  await persist(destination);
  saveMigration(app, null);
  return destination;
}
async function moveLibraryData(app, storage, migration) {
  const { from, to, moves } = migration;
  for (const name of folders) {
    const source = from + "/" + name;
    const destination = to + "/" + name;
    const step = moves[name];
    const old = app.vault.getAbstractFileByPath(source);
    const targetExists = await app.vault.adapter.exists(destination, false);
    if (step.phase === "absent") {
      if (old || await app.vault.adapter.exists(source, false)) throw conflict(source);
      if (targetExists) throw conflict(destination);
      continue;
    }
    if (step.phase !== "done" && old instanceof import_obsidian3.TFolder) {
      if (targetExists) throw conflict(destination);
      if (step.phase === "pending") step.entries = entries(old);
      step.phase = "moving";
      saveMigration(app, migration);
      try {
        await storage.ensureFolder(to);
        if (await app.vault.adapter.exists(destination, false)) throw conflict(destination);
        await app.fileManager.renameFile(old, destination);
      } catch (error) {
        throw new Error("Could not move " + source + " to " + destination + ". " + (error instanceof Error ? error.message : ""));
      }
    } else if (old || await app.vault.adapter.exists(source, false) || step.phase === "pending") {
      throw conflict(source);
    }
    const target = app.vault.getAbstractFileByPath(destination);
    if (!(target instanceof import_obsidian3.TFolder) || JSON.stringify(entries(target)) !== JSON.stringify(step.entries)) {
      throw conflict(destination);
    }
    step.phase = "done";
    saveMigration(app, migration);
  }
  await updateReferences(app, from, to);
}
async function updateReferences(app, from, to) {
  const prefix = from + "/_refs/";
  const newPrefix = to + "/_refs/";
  for (const file of app.vault.getMarkdownFiles()) {
    if (file.path.startsWith(to + "/_state/")) continue;
    const original = await app.vault.read(file);
    if (!original.includes(prefix)) continue;
    const rewrite = (content) => content.replace(
      /\[\[([^\]\n#|]+\.pdf)(?=[#|\]])/g,
      (link, path) => path.startsWith(prefix) && idPattern.test(path.slice(prefix.length, -4)) ? "[[" + newPrefix + path.slice(prefix.length) : link
    );
    const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(original);
    if (header?.[1].includes(prefix) && /^refPath\s*:/m.test(header[1])) {
      const ref = (0, import_obsidian3.parseYaml)(header[1])?.refPath;
      if (typeof ref === "string" && ref.startsWith(prefix) && ref.endsWith(".pdf") && idPattern.test(ref.slice(prefix.length, -4))) {
        await app.fileManager.processFrontMatter(file, (data) => {
          if (data.refPath === ref) data.refPath = newPrefix + ref.slice(prefix.length);
        });
      }
    }
    if (rewrite(original) !== original) await app.vault.process(file, rewrite);
  }
}

// local-typescript:src/main.ts
init_model();

// local-typescript:src/remote.ts
var import_obsidian4 = require("obsidian");
init_model();
var CatalogPendingError = class extends Error {
};
var MAX_CATALOG_PAGES = 500;
var MAX_CATALOG_BOOKS = 5e4;
var CATALOG_TIMEOUT_MS = 6e4;
var REMOTE_REQUEST_TIMEOUT_MS = 15e3;
var MAX_PENDING_REMOTE_REQUESTS = 4;
var REMOTE_REQUEST_TIMEOUT_MESSAGE = "Remote request timed out after 15 seconds. Obsidian does not cancel this request; retry after it finishes.";
var pendingRequests = /* @__PURE__ */ new Map();
var timedOutOrigins = /* @__PURE__ */ new Set();
async function requestServer(origin, path, method = "GET", headers, timeoutMs = REMOTE_REQUEST_TIMEOUT_MS, timeoutMessage = REMOTE_REQUEST_TIMEOUT_MESSAGE) {
  const requestOrigin = new URL(origin).origin;
  if (timedOutOrigins.has(requestOrigin)) {
    throw new Error("A previous request to this server is still pending after a timeout. Retry after it finishes.");
  }
  const pending = [...pendingRequests.values()].reduce((total, requests2) => total + requests2.size, 0);
  if (pending >= MAX_PENDING_REMOTE_REQUESTS) {
    throw new Error("Too many remote requests are still pending. Wait for them to finish before retrying.");
  }
  const request = Promise.resolve().then(() => (0, import_obsidian4.requestUrl)({
    url: new URL(path, origin).href,
    ...method !== "GET" ? { method } : {},
    ...headers ? { headers } : {},
    throw: false
  }));
  const requests = pendingRequests.get(requestOrigin) ?? /* @__PURE__ */ new Set();
  requests.add(request);
  pendingRequests.set(requestOrigin, requests);
  const release = () => {
    const current = pendingRequests.get(requestOrigin);
    current?.delete(request);
    if (!current?.size) {
      pendingRequests.delete(requestOrigin);
      timedOutOrigins.delete(requestOrigin);
    }
  };
  void request.then(release, release);
  let timer;
  const timeoutError = new Error(timeoutMessage);
  try {
    return await Promise.race([
      request,
      new Promise((_, reject) => {
        timer = window.setTimeout(() => {
          timedOutOrigins.add(requestOrigin);
          reject(timeoutError);
        }, timeoutMs);
      })
    ]);
  } catch (error) {
    if (error === timeoutError) throw error;
    throw new Error(`Could not reach the library server. Open ${origin}/health on this device and check access to the private network and whether the device trusts the HTTPS certificate.`);
  } finally {
    window.clearTimeout(timer);
  }
}
async function checkServer(request) {
  const response = await request("/health");
  if (response.status !== 200 || typeof response.json?.version !== "string") {
    throw new Error("Unexpected server response (HTTP " + response.status + ").");
  }
  if (response.json.catalogReady !== true) {
    throw new CatalogPendingError("The server is reachable. The library is indexing or the disk is unavailable. Try again after indexing finishes.");
  }
  const catalogVersion = response.json.catalogVersion;
  return typeof catalogVersion === "string" && catalogVersion ? catalogVersion : void 0;
}
async function fetchCatalog(origin, request) {
  let pages = 0;
  let booksReceived = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const books = [];
    const cursors = /* @__PURE__ */ new Set();
    let version;
    let cursor = "";
    do {
      if (pages >= MAX_CATALOG_PAGES) {
        throw new Error("Catalog synchronization exceeded the limit of 500 page requests.");
      }
      pages++;
      const response = await request("/api/v1/books" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""));
      if (response.status === 409) break;
      if (response.status !== 200) throw new Error("Catalog request failed (HTTP " + response.status + ").");
      const data = response.json;
      if (Array.isArray(data?.books) && data.books.length > MAX_CATALOG_BOOKS - booksReceived) {
        throw new Error("Catalog synchronization exceeded the limit of 50,000 books.");
      }
      if (!data || typeof data.version !== "string" || typeof data.nextCursor !== "string" || version !== void 0 && version !== data.version || !validBooks(data.books, origin) || cursors.has(data.nextCursor)) {
        throw new Error("The server returned an incompatible catalog.");
      }
      version = data.version;
      booksReceived += data.books.length;
      for (const book of data.books) books.push(book);
      cursor = data.nextCursor;
      cursors.add(cursor);
      if (!cursor && version !== void 0 && validBooks(books, origin)) return { version, books };
    } while (cursor);
  }
  throw new Error("Could not fetch a consistent catalog version.");
}
async function checkPDF(url) {
  const response = await requestServer(
    new URL(url).origin,
    url,
    "HEAD",
    void 0,
    REMOTE_REQUEST_TIMEOUT_MS,
    "PDF availability check timed out after 15 seconds. Obsidian does not cancel this request; retry after it finishes."
  );
  if (response.status === 404) throw new Error("Book not found on the server.");
  if (response.status === 415) throw new Error("The file is incompatible with the PDF reader.");
  if (response.status === 401 || response.status === 403) throw new Error("PDF access is unavailable on this network.");
  if (response.status !== 200) throw new Error("PDF unavailable (HTTP " + response.status + ").");
  if (!Object.entries(response.headers).some(([name, value]) => name.toLowerCase() === "content-type" && value.toLowerCase().startsWith("application/pdf"))) {
    throw new Error("The server did not return a compatible PDF.");
  }
}
var RemoteLibraryProvider = class {
  constructor(origin) {
    this.origin = origin;
    // Refresh and connection checks create one provider per synchronization.
    __publicField(this, "deadline", performance.now() + CATALOG_TIMEOUT_MS);
    __publicField(this, "requestCatalog", async (path, method, headers) => {
      const remaining = this.deadline - performance.now();
      const timeoutError = new Error("Catalog synchronization timed out after 60 seconds. Try refreshing the library again.");
      if (remaining <= 0) throw timeoutError;
      const response = await requestServer(
        this.origin,
        path,
        method,
        headers,
        Math.min(REMOTE_REQUEST_TIMEOUT_MS, remaining),
        remaining <= REMOTE_REQUEST_TIMEOUT_MS ? timeoutError.message : REMOTE_REQUEST_TIMEOUT_MESSAGE
      );
      if (performance.now() >= this.deadline) throw timeoutError;
      return response;
    });
  }
  ownsReference(id, url) {
    return url === this.origin + "/api/v1/books/" + id + "/file";
  }
  checkVersion() {
    return checkServer(this.requestCatalog);
  }
  readCatalog() {
    return fetchCatalog(this.origin, this.requestCatalog);
  }
  async deleteMissingBook(id, version) {
    const response = await this.requestCatalog("/api/v1/books/" + encodeURIComponent(id), "DELETE", { "If-Match": version });
    if (response.status === 409) throw new Error("The catalog changed. Refresh and try again.");
    if (response.status === 404) throw new Error("This missing book is no longer in the catalog.");
    if (response.status !== 200) throw new Error("Could not remove the missing book (HTTP " + response.status + ").");
  }
  checkPDF(url) {
    return checkPDF(url);
  }
};

// local-typescript:src/view.ts
var import_obsidian6 = require("obsidian");
init_model();

// local-typescript:src/settings.ts
var import_obsidian5 = require("obsidian");
init_model();
function showChoiceMenu(button, options, value, select, left = false) {
  const menu = new import_obsidian5.Menu();
  for (const [key, label] of options) {
    menu.addItem((item) => item.setTitle(label).setChecked(key === value).onClick(() => select(key)));
  }
  const rect = button.getBoundingClientRect();
  button.setAttribute("aria-expanded", "true");
  menu.onHide(() => button.setAttribute("aria-expanded", "false"));
  menu.showAtPosition({ x: rect.left, y: rect.bottom + 4, width: rect.width, overlap: true, left }, button.ownerDocument);
}
function addSourceIcon(parent, icon, cls) {
  const el = parent.createSpan({ cls, attr: { "aria-hidden": "true" } });
  (0, import_obsidian5.setIcon)(el, icon);
  return el;
}
function settingsGroup(parent, title, icon) {
  const section = parent.createEl("section", { cls: "ol-settings-section" });
  if (title && icon) {
    const heading = section.createEl("h3");
    (0, import_obsidian5.setIcon)(heading.createSpan({ attr: { "aria-hidden": "true" } }), icon);
    heading.createSpan({ text: title });
  }
  return section.createDiv("ol-settings-group");
}
function renderLibrarySourceSettings(container, plugin, onSuccess) {
  const source = settingsGroup(container, onSuccess ? void 0 : "Library source", "server");
  let localPath = plugin.localFolder;
  let serverAddress = plugin.origin;
  let sourceType = localPath && import_obsidian5.Platform.isDesktopApp ? "local" : serverAddress ? "server" : "";
  const location = new import_obsidian5.Setting(source).setName("Storage location");
  location.settingEl.addClass("ol-storage-location");
  const fields = source.createDiv("ol-source-fields ol-settings-divider");
  let setSourceDisabled = () => {
  };
  const options = [
    ["local", import_obsidian5.Platform.isDesktopApp ? "Local folder" : "Local folder (Desktop only)"],
    ["server", "Remote server"]
  ];
  const sourceIcon = () => sourceType === "local" ? "folder" : "server";
  const changeSource = (value) => {
    sourceType = value;
    renderSource();
  };
  const renderSource = () => {
    location.setDesc(sourceType === "local" ? "Read PDFs from a local or shared folder this computer can access." : sourceType === "server" || import_obsidian5.Platform.isMobile ? "Connect to your library over private HTTPS." : "Choose a local folder or connect to a remote server.");
    fields.empty();
    if (!sourceType) return;
    const local = sourceType === "local";
    const row = new import_obsidian5.Setting(fields).setName(local ? "PDF folder" : "Server address").setDesc(local ? "Enter an absolute path, such as C:\\Books or \\\\files.home\\shares\\books." : "Enter the private HTTPS address of your library server.");
    row.settingEl.addClass("ol-source-setting");
    row.addText((input) => {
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
      const statusIcon = onSuccess ? addSourceIcon(status, "circle-minus", "ol-source-status-icon") : void 0;
      const statusCopy = onSuccess ? status.createDiv("ol-source-status-copy") : void 0;
      const statusTitle = statusCopy?.createDiv("ol-source-status-title");
      const statusDetail = statusCopy?.createDiv("ol-source-status-detail");
      const setState = (state, message, detail = "", icon = "circle-alert") => {
        status.dataset.state = state;
        actions.dataset.state = state;
        if (statusIcon && statusTitle && statusDetail) {
          (0, import_obsidian5.setIcon)(statusIcon, icon);
          statusTitle.setText(message);
          statusDetail.setText(detail);
        } else status.setText(message);
      };
      const serverOrigin = (value) => {
        if (/^(?:smb:\/\/|\\\\|\/\/)/i.test(value.trim())) {
          throw new Error(import_obsidian5.Platform.isMobile ? "Your Linux server needs access to the shared folder. Enter the server's private HTTPS address here." : "Choose Local folder to use this shared folder directly, or enter your server's private HTTPS address.");
        }
        try {
          return endpoint(value);
        } catch {
          throw new Error("Enter a valid HTTPS server address.");
        }
      };
      const show = () => {
        input.inputEl.setAttribute("aria-invalid", "false");
        const value = input.getValue();
        let active = local && Boolean(plugin.localFolder) && value === plugin.localFolder;
        if (!local && value.trim()) {
          try {
            active = !plugin.localFolder && serverOrigin(value) === plugin.origin;
          } catch (error) {
            input.inputEl.setAttribute("aria-invalid", "true");
            setState("error", error.message);
            return;
          }
        }
        if (!active) return setState("idle", local ? "Folder not scanned" : "Connection not tested", "", "circle-minus");
        if (plugin.error) return setState(plugin.connected ? "warning" : "error", plugin.error);
        if (plugin.connected) {
          const books = plugin.books.length + (plugin.books.length === 1 ? " book" : " books");
          return onSuccess ? setState("connected", "Connected", books + " available", "circle-check") : setState("connected", "Connected \xC2\xB7 " + books);
        }
        setState("error", "Unavailable");
      };
      input.onChange((value) => {
        if (local) localPath = value;
        else serverAddress = value;
        show();
      });
      show();
      const action = actions.createEl("button", { text: local ? "Load books" : "Test connection" });
      if (onSuccess) action.prepend(addSourceIcon(action, "refresh-cw", "ol-source-action-icon"));
      action.addEventListener("click", async () => {
        action.disabled = true;
        setSourceDisabled(true);
        input.setDisabled(true);
        setState("busy", local ? "Scanning folder..." : "Testing connection...", "", "clock");
        try {
          if (local) {
            await plugin.useLocalFolder(input.getValue());
            localPath = plugin.localFolder;
            input.setValue(localPath);
          } else {
            await plugin.connect(serverOrigin(input.getValue()));
            serverAddress = plugin.origin;
            input.setValue(serverAddress);
          }
          show();
          if (!plugin.error) onSuccess?.();
        } catch (error) {
          setState(error instanceof CatalogPendingError ? "warning" : "error", error instanceof Error ? error.message : "Could not set up the library source.");
        } finally {
          action.disabled = false;
          setSourceDisabled(false);
          input.setDisabled(false);
        }
      });
    });
    if (!local) {
      const guide = fields.createEl("details", { cls: "ol-server-guide" });
      const summary = guide.createEl("summary");
      for (const icon of onSuccess ? ["book-open"] : ["chevron-right", "chevron-down"]) (0, import_obsidian5.setIcon)(summary.createSpan({ cls: "ol-guide-" + icon, attr: { "aria-hidden": "true" } }), icon);
      summary.createSpan({ text: "Server setup guide" });
      if (onSuccess) addSourceIcon(summary, "chevron-right", "ol-source-chevron");
      const steps = guide.createEl("ol");
      steps.createEl("li", { text: "On a Linux computer with access to your PDFs, follow the installation guide to start the library server." });
      steps.createEl("li", { text: "Use Tailscale Serve or an existing private HTTPS proxy to reach the server from this device." });
      steps.createEl("li", { text: "Paste the private HTTPS address above and select Test connection." });
      guide.createEl("a", { text: "Read the full server setup guide", href: "https://github.com/Klawns/folio-shelf/blob/main/docs/server-setup.md" });
    }
  };
  if (import_obsidian5.Platform.isDesktopApp) {
    const button = location.controlEl.createEl("button", { cls: onSuccess ? "ol-source-select" : "ol-filter-button", attr: { type: "button", "aria-haspopup": "menu", "aria-expanded": "false" } });
    const icon = onSuccess ? addSourceIcon(button, sourceIcon(), "ol-source-field-icon") : void 0;
    const label = button.createSpan();
    addSourceIcon(button, "chevron-down", "ol-source-chevron");
    const updateButton = () => {
      const text = options.find(([value]) => value === sourceType)?.[1] ?? "Choose a source";
      label.setText(text);
      button.setAttribute("aria-label", "Storage location: " + text);
      if (icon) (0, import_obsidian5.setIcon)(icon, sourceIcon());
    };
    updateButton();
    button.addEventListener("click", () => showChoiceMenu(button, options, sourceType, (value) => {
      if (value !== sourceType) {
        changeSource(value);
        updateButton();
      }
    }));
    setSourceDisabled = (disabled) => {
      button.disabled = disabled;
    };
  } else {
    location.addDropdown((selector) => {
      const icon = onSuccess ? addSourceIcon(location.controlEl, sourceIcon(), "ol-source-field-icon") : void 0;
      if (onSuccess) addSourceIcon(location.controlEl, "chevron-down", "ol-source-chevron");
      selector.addOption("", "Choose a source");
      for (const [value, label] of options) selector.addOption(value, label);
      selector.setValue(sourceType);
      selector.selectEl.options[0].disabled = true;
      selector.selectEl.options[1].disabled = true;
      selector.selectEl.setAttribute("aria-label", "Storage location");
      selector.onChange((value) => {
        if (value === "server") {
          changeSource(value);
          if (icon) (0, import_obsidian5.setIcon)(icon, sourceIcon());
        }
      });
      setSourceDisabled = (disabled) => {
        selector.setDisabled(disabled);
      };
    });
  }
  renderSource();
}

// local-typescript:src/missing.ts
var MISSING_RETENTION_MS = 7 * 24 * 60 * 60 * 1e3;
function pausedDuration(lastSuccessfulScan, pausedAt, now, interval) {
  if (pausedAt !== void 0) return Math.max(0, now - pausedAt);
  if (lastSuccessfulScan === void 0 || now - lastSuccessfulScan <= interval * 2) return 0;
  return Math.max(0, now - (lastSuccessfulScan + interval));
}
function reconcileMissingBooks(current, previous, now, pausedFor) {
  const found = new Set(current.map((book) => book.id));
  const books = current.map((book) => ({ ...book, availability: "available", missingSince: void 0 }));
  for (const old of previous) {
    if (found.has(old.id)) continue;
    const previousMissingSince = old.availability === "missing" && old.missingSince ? Date.parse(old.missingSince) : Number.NaN;
    const missingSince = Number.isFinite(previousMissingSince) ? previousMissingSince + pausedFor : now;
    if (now - missingSince >= MISSING_RETENTION_MS) continue;
    books.push({ ...old, availability: "missing", missingSince: new Date(missingSince).toISOString() });
  }
  return books;
}

// local-typescript:src/view.ts
var VIEW = "folio-shelf";
var DETAILS_VIEW = "folio-shelf-details";
var BookDetailsView = class extends import_obsidian6.ItemView {
  getViewType() {
    return DETAILS_VIEW;
  }
  getDisplayText() {
    return "Book details";
  }
  getIcon() {
    return "book-open";
  }
  async onOpen() {
    this.contentEl.addClass("ol-book-details");
    this.contentEl.createEl("p", { text: "Open a book's details from the Library.", cls: "ol-secondary" });
  }
};
function showChoiceMenu2(button, options, value, select, left = false) {
  const menu = new import_obsidian6.Menu();
  for (const [key, label] of options) {
    menu.addItem((item) => item.setTitle(label).setChecked(key === value).onClick(() => select(key)));
  }
  const rect = button.getBoundingClientRect();
  button.setAttribute("aria-expanded", "true");
  menu.onHide(() => {
    button.setAttribute("aria-expanded", "false");
    button.focus();
  });
  menu.showAtPosition({ x: rect.left, y: rect.bottom + 4, width: rect.width, overlap: true, left }, button.ownerDocument);
}
var PAGE_SIZE = 10;
var unreadProgress = readingProgress([]);
var STATUSES = [["", "All statuses"], ["reading", "Reading"], ["new", "Unread"], ["done", "Finished"], ["favorite", "Favorites"]];
var SORTS = [["title", "Title"], ["author", "Author"], ["reading", "Last read"], ["added", "Recently added"]];
var collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
var normalize = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en");
var LibraryView = class extends import_obsidian6.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    __publicField(this, "query", "");
    __publicField(this, "category", "");
    __publicField(this, "status", "");
    __publicField(this, "showMissing", false);
    __publicField(this, "page", 1);
    __publicField(this, "isRenderingEnabled", false);
    __publicField(this, "body");
    __publicField(this, "message");
    __publicField(this, "syncFilters");
    __publicField(this, "clearFilters");
    __publicField(this, "sort", "title");
    __publicField(this, "layoutButtons", /* @__PURE__ */ new Map());
    __publicField(this, "summary");
    __publicField(this, "resultCount");
    __publicField(this, "sectionTitle");
    __publicField(this, "missingToggle");
    __publicField(this, "resume");
    __publicField(this, "details");
    __publicField(this, "detailsRequest", 0);
    __publicField(this, "connectionButton");
    __publicField(this, "refreshButton");
    __publicField(this, "personals", /* @__PURE__ */ new Map());
    __publicField(this, "progress", /* @__PURE__ */ new Map());
    __publicField(this, "books", []);
  }
  getViewType() {
    return VIEW;
  }
  getDisplayText() {
    return "Library";
  }
  getIcon() {
    return "library";
  }
  get isOpen() {
    return this.isRenderingEnabled;
  }
  async onOpen() {
    await this.mountLibrary();
  }
  async mountLibrary() {
    if (this.isRenderingEnabled) return;
    const root = this.contentEl;
    root.empty();
    root.addClass("ol-library");
    const bar = root.createDiv("ol-toolbar");
    bar.createEl("h2", { text: "Library" });
    this.connectionButton = this.button(bar, "", () => this.connection());
    this.connectionButton.addClass("ol-connection");
    this.refreshButton = this.iconButton(bar, "Refresh library", "refresh-cw", () => this.plugin.refresh());
    this.summary = root.createDiv("ol-secondary");
    this.message = root.createDiv({ cls: "ol-message", attr: { role: "status" } });
    const toolbar = root.createDiv("ol-toolbar ol-filters");
    const search = toolbar.createEl("input", {
      type: "search",
      placeholder: "Search by title or author",
      attr: { "aria-label": "Search by title or author" }
    });
    search.value = this.query;
    search.addEventListener("input", () => {
      this.query = search.value;
      this.reset();
    });
    const filterModal = import_obsidian6.Platform.isMobile ? new import_obsidian6.Modal(this.app) : void 0;
    filterModal?.setTitle("Filter and sort");
    if (filterModal) this.iconButton(toolbar, "Filter and sort", "list-filter", () => filterModal.open());
    const filters = (filterModal?.contentEl ?? toolbar).createDiv("ol-toolbar ol-filter-controls");
    const updateStatus = this.filterControl(filters, "Reading status", (value) => {
      this.status = value;
    });
    const updateCategory = this.filterControl(filters, "Category", (value) => {
      this.category = value;
    });
    const updateSort = this.filterControl(filters, "Sort by", (value) => {
      this.sort = value;
    });
    this.syncFilters = (categories) => {
      updateStatus(STATUSES, this.status);
      updateCategory([["", "All categories"], ...categories.map((name) => [name, name])], this.category);
      updateSort(SORTS, this.sort);
    };
    this.clearFilters = () => {
      this.query = search.value = this.category = this.status = "";
      this.reset();
      search.focus();
    };
    this.resume = root.createDiv("ol-resume-section");
    const heading = root.createDiv("ol-toolbar ol-section-heading");
    this.sectionTitle = heading.createEl("h3", { text: "All books" });
    this.resultCount = heading.createSpan({ cls: "ol-result-count ol-secondary" });
    this.missingToggle = this.button(heading, "", () => {
      this.showMissing = !this.showMissing;
      this.reset();
    });
    this.missingToggle.addClass("ol-missing-toggle");
    this.missingToggle.setAttribute("aria-pressed", "false");
    for (const [layout, label, icon] of [["grid", "Grid", "layout-grid"], ["list", "List", "list"]]) {
      this.layoutButtons.set(layout, this.iconButton(heading, label, icon, async () => {
        this.plugin.appearance.layout = layout;
        this.plugin.redraw();
        await this.plugin.saveSettings();
      }));
    }
    this.body = root.createDiv();
    this.isRenderingEnabled = true;
    await this.render();
    this.plugin.libraryViewOpened();
  }
  filterControl(parent, name, change) {
    const selectValue = (value2) => {
      change(value2);
      this.reset();
    };
    if (import_obsidian6.Platform.isMobile) {
      const select = parent.createEl("select", { attr: { "aria-label": name } });
      select.addEventListener("change", () => selectValue(select.value));
      return (options2, value2) => {
        select.empty();
        for (const [key, text] of options2) select.createEl("option", { value: key, text });
        select.value = value2;
      };
    }
    let options = [];
    let value = "";
    const button = this.button(parent, "", () => showChoiceMenu2(button, options, value, selectValue, name === "Sort by"));
    button.addClass("ol-filter-button");
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    const label = button.createSpan();
    (0, import_obsidian6.setIcon)(button.createSpan({ attr: { "aria-hidden": "true" } }), "chevron-down");
    return (nextOptions, nextValue) => {
      options = nextOptions;
      value = nextValue;
      const text = options.find(([key]) => key === value)?.[1] ?? name;
      label.setText(text);
      button.setAttribute("aria-label", name + ": " + text);
    };
  }
  updateFilters() {
    const categories = [...new Set(this.visibleBooks().map((book) => this.categoryFor(book)))].sort(collator.compare);
    if (this.category && !categories.includes(this.category)) this.category = "";
    this.syncFilters(categories);
  }
  async onClose() {
    this.isRenderingEnabled = false;
  }
  async render() {
    if (!this.isRenderingEnabled) return;
    this.personals = this.plugin.storage.personals();
    const deleted = this.plugin.storage.deletedBookIds();
    this.books = this.plugin.books.filter((book) => !deleted.has(book.id));
    const entries2 = this.plugin.storage.progress();
    this.progress.clear();
    for (const book of this.books) {
      const history = entries2.get(book.id);
      if (history?.length) this.progress.set(book.id, readingProgress(history, book.pageCount));
    }
    this.updateFilters();
    const missingCount = this.books.filter((book) => book.availability === "missing").length;
    this.missingToggle.hidden = missingCount === 0;
    this.missingToggle.setText("Missing (" + missingCount + ")");
    this.missingToggle.setAttribute("aria-pressed", String(this.showMissing));
    this.sectionTitle.setText(this.showMissing ? "Missing books" : "All books");
    const local = Boolean(this.plugin.localFolder);
    const configured = local || Boolean(this.plugin.origin);
    this.refreshButton.hidden = !configured;
    this.refreshButton.disabled = this.plugin.busy || Boolean(this.plugin.dataMigration);
    const state = this.plugin.busy ? "Refreshing" : this.plugin.connected ? local ? "Local folder" : "Connected" : configured ? "Unavailable" : "Set up library";
    this.connectionButton.setText(state);
    this.connectionButton.dataset.connected = String(this.plugin.connected === true);
    this.connectionButton.setAttribute("aria-label", configured ? state + ". Show library connection" : state);
    const available = this.books.filter((book) => book.availability === "available");
    const reading = available.filter((book) => this.progressFor(book).status === "reading").length;
    this.summary.setText(this.bookCount(available.length) + " / " + reading + " in progress");
    this.message.setText([
      this.plugin.busy ? "Loading library..." : "",
      this.plugin.error,
      this.plugin.pdfPlusStatus() === "disabled" ? "Enable PDF++ to open external references." : ""
    ].filter(Boolean).join(" "));
    if (this.plugin.pdfPlusStatus() === "disabled") this.message.createEl("a", {
      text: " PDF++ instructions",
      href: "https://ryotaushio.github.io/obsidian-pdf-plus/external-pdf-files.html",
      attr: { target: "_blank", rel: "noopener noreferrer" }
    });
    this.drawResume();
    const appearance = this.plugin.appearance;
    this.contentEl.style.setProperty("--ol-cover-size", (appearance?.coverSize ?? 150) + "px");
    for (const [layout, button] of this.layoutButtons) {
      button.setAttribute("aria-pressed", String(layout === (appearance?.layout ?? "grid")));
    }
    this.refreshDetails();
    this.draw();
  }
  refreshDetails() {
    const selected = this.details;
    if (!selected) return;
    const leaf = selected.view.leaf;
    if (!this.app.workspace.getLeavesOfType(DETAILS_VIEW).includes(leaf)) {
      this.details = void 0;
      return;
    }
    const book = this.books.find((book2) => book2.id === selected.bookId);
    if (book) this.renderDetails(selected.view.contentEl, book, () => leaf.detach());
    else leaf.detach();
  }
  bookCount(count) {
    return count + (count === 1 ? " book" : " books");
  }
  reset() {
    this.page = 1;
    this.updateFilters();
    this.draw();
  }
  visibleBooks() {
    return this.books.filter((book) => book.availability === "missing" === this.showMissing);
  }
  missingTime(book) {
    if (!this.plugin.connected) return "Removal paused while the library source is unavailable";
    const started = book.missingSince ? Date.parse(book.missingSince) : Date.now();
    const remaining = Math.max(0, MISSING_RETENTION_MS - Math.max(0, Date.now() - started));
    if (remaining < 60 * 60 * 1e3) return "Removal in " + Math.max(1, Math.ceil(remaining / (60 * 1e3))) + " min";
    if (remaining < 24 * 60 * 60 * 1e3) return "Removal in " + Math.ceil(remaining / (60 * 60 * 1e3)) + " hr";
    return "Removal in " + Math.ceil(remaining / (24 * 60 * 60 * 1e3)) + " days";
  }
  title(book) {
    return this.personals.get(book.id)?.customTitle || book.title;
  }
  categoryFor(book) {
    return this.personals.get(book.id)?.customCategory || book.category;
  }
  progressFor(book) {
    return this.progress.get(book.id) ?? unreadProgress;
  }
  drawResume() {
    this.resume.empty();
    const reading = this.books.filter((book) => this.progressFor(book).status === "reading" && book.availability === "available").sort((a, b) => this.progressFor(b).lastRead.localeCompare(this.progressFor(a).lastRead));
    if (!reading.length) return;
    const heading = this.resume.createEl("h3", { text: "Continue reading", cls: "ol-section-heading" });
    heading.createSpan({ text: String(reading.length), cls: "ol-result-count ol-secondary" });
    const shelf = this.resume.createDiv("ol-resume");
    for (const book of reading) {
      const title = this.title(book);
      const current = this.progressFor(book).current;
      const label = (current ? "Continue reading " : "Resolve reading progress for ") + title;
      const item = this.button(shelf, "", () => this.continue(book));
      item.addClass("ol-resume-book");
      item.setAttribute("aria-label", label);
      (0, import_obsidian6.setTooltip)(item, label);
      this.renderCover(item, book);
      const info = item.createSpan({ cls: "ol-resume-info" });
      info.createSpan({ text: title, cls: "ol-card-title" });
      if (this.plugin.appearance?.showProgress !== false) this.renderProgress(info, book);
      const action = item.createSpan({ cls: "ol-resume-action", attr: { "aria-hidden": "true" } });
      (0, import_obsidian6.setIcon)(action, current ? "play" : "book-open");
    }
  }
  draw() {
    this.body.empty();
    const books = this.visibleBooks();
    if (!books.length) {
      this.resultCount.setText("");
      if (this.plugin.busy) return;
      const configured = this.plugin.origin || this.plugin.localFolder;
      const unavailable = configured && !this.plugin.connected;
      this.body.createEl("p", { text: this.showMissing ? "No missing books." : unavailable ? "Library unavailable" : "Your library is empty" });
      if (this.showMissing) return;
      if (!configured) this.body.createEl("p", { text: "Connect a folder or server to get started.", cls: "ol-secondary" });
      if (unavailable) this.button(this.body, "Reconnect", () => this.plugin.refresh());
      else this.button(this.body, "Configure library", () => this.configure());
      return;
    }
    const query = normalize(this.query.trim());
    const filtered = books.filter((book) => {
      if (this.category && this.category !== this.categoryFor(book)) return false;
      const matchesStatus = !this.status || (this.status === "favorite" ? this.personals.get(book.id)?.favorite : this.progressFor(book).status === this.status);
      return matchesStatus && normalize(this.title(book) + " " + (book.author ?? "")).includes(query);
    }).sort((a, b) => {
      const order = this.sort === "author" ? collator.compare(a.author ?? "", b.author ?? "") : this.sort === "reading" ? this.progressFor(b).lastRead.localeCompare(this.progressFor(a).lastRead) : this.sort === "added" ? (this.plugin.addedAt[b.id] ?? 0) - (this.plugin.addedAt[a.id] ?? 0) : 0;
      return order || collator.compare(this.title(a), this.title(b));
    });
    this.resultCount.setText(String(filtered.length));
    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    this.page = Math.min(this.page, pageCount);
    if (!filtered.length) {
      this.body.createEl("p", { text: "No books found. Try another search or clear the filters." });
      this.button(this.body, "Clear filters", this.clearFilters);
      return;
    }
    const grid = this.body.createDiv(this.plugin.appearance?.layout === "list" ? "ol-list" : "ol-grid");
    const start = (this.page - 1) * PAGE_SIZE;
    for (const book of filtered.slice(start, start + PAGE_SIZE)) this.card(grid, book);
    if (pageCount < 2) return;
    const navigation = this.body.createEl("nav", { cls: "ol-toolbar", attr: { "aria-label": "Library pages" } });
    const move = (offset) => {
      this.page += offset;
      this.draw();
      this.body.querySelector(".ol-card-open")?.focus();
    };
    this.button(navigation, "Previous", () => move(-1)).disabled = this.page === 1;
    navigation.createEl("span", { text: "Page " + this.page + " of " + pageCount });
    this.button(navigation, "Next", () => move(1)).disabled = this.page === pageCount;
  }
  renderProgress(parent, book, showPage = true) {
    const { current: progress, conflict: conflict2, percent, status: readingStatus } = this.progressFor(book);
    const status = book.availability === "missing" ? "Unavailable" : conflict2 ? "Conflicting reading progress" : progress?.completed ? "Finished" : readingStatus === "reading" ? "Page " + progress?.page : "Not started";
    const row = parent.createSpan({ cls: "ol-progress" });
    const label = row.createSpan({ cls: "ol-progress-label ol-secondary" });
    label.createSpan({ text: showPage || !progress || progress.completed || book.availability === "missing" ? status : "" });
    if (percent !== void 0 && book.availability !== "missing") {
      label.createSpan({ text: percent + "%" });
      row.createEl("progress", { attr: { value: percent, max: 100, "aria-label": "Reading progress" } });
    }
  }
  card(grid, book) {
    const title = this.title(book);
    const card = grid.createEl("article", { cls: "ol-card" });
    const open = this.button(card, "", () => this.continue(book));
    open.addClass("ol-card-open");
    open.setAttribute("aria-label", "Open " + title);
    open.title = title;
    open.disabled = book.availability === "missing";
    this.renderCover(open, book);
    const info = open.createSpan({ cls: "ol-card-info" });
    info.createSpan({ text: title, cls: "ol-card-title" });
    if (book.author) info.createSpan({ text: book.author, cls: "ol-secondary ol-card-author" });
    const footer = card.createDiv("ol-card-footer");
    if (book.availability === "missing") footer.createSpan({ text: this.missingTime(book), cls: "ol-secondary" });
    if (this.plugin.appearance?.showProgress !== false || book.availability === "missing") this.renderProgress(footer, book);
    const menu = this.iconButton(footer, "Options for " + title, "ellipsis", () => this.showMenu(menu, book));
    card.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      this.bookMenu(book).showAtMouseEvent(event);
    });
  }
  showMenu(button, book) {
    const position = button.getBoundingClientRect();
    this.bookMenu(book, button).showAtPosition({ x: position.left, y: position.bottom });
  }
  bookMenu(book, returnFocus) {
    const options = new import_obsidian6.Menu();
    const add = (label, icon, action) => options.addItem((item) => item.setTitle(label).setIcon(icon).onClick(() => void this.plugin.run(async () => action())));
    const { current: progress, conflict: conflict2 } = this.progressFor(book);
    if (book.availability === "available") {
      add("Open book", "book-open", () => this.continue(book));
      if (!import_obsidian6.Platform.isMobile) add("Open to the side", "columns-2", () => this.continue(book, true));
      if ((progress?.page ?? 1) > 1) add("Open at first page", "file-text", () => this.plugin.openBook(book));
      add("Copy PDF link", "link", () => this.plugin.copyLink(book));
    }
    options.addSeparator();
    add("Open book record", "notebook-pen", () => this.plugin.openNote(book));
    add("Create note", "file-plus", () => this.studyNoteDialog(book, returnFocus));
    add("Link folder...", "folder", () => this.folderDialog(book));
    options.addSeparator();
    add("Book details", "info", () => this.showBookDetails(book));
    add("Edit metadata", "pencil", () => this.editMetadata(book));
    const favorite = this.personals.get(book.id)?.favorite === true;
    add(favorite ? "Remove from favorites" : "Add to favorites", "star", () => this.plugin.personalize(book, { favorite: !favorite }));
    if (book.availability === "available" && !book.source && (book.pageCount ?? 0) > 1) {
      add("Change cover...", "image", () => this.coverDialog(book));
    }
    options.addSeparator();
    add(conflict2 ? "Resolve reading progress..." : "Confirm page...", "book-open-check", () => this.showBookProgress(book));
    if (!conflict2 && !progress?.completed) add("Mark as finished", "check", () => this.markFinished(book));
    if (!conflict2 && progress && (progress.completed || progress.page > 1)) add("Reset progress...", "rotate-ccw", () => this.resetProgressDialog(book, progress));
    options.addSeparator();
    if (book.availability === "missing") {
      add("Restore and check source...", "refresh-cw", () => this.restoreDialog(book));
      add("Remove permanently...", "trash-2", () => this.removeMissingDialog(book));
    } else add("Delete from library...", "trash-2", () => this.deleteDialog(book));
    if (returnFocus) options.onHide(() => {
      if (returnFocus.ownerDocument.activeElement?.closest(".modal")) return;
      returnFocus.focus();
    });
    return options;
  }
  restoreDialog(book) {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Restore book?");
    modal.contentEl.createEl("p", { text: "Rescan the library source now. If the same book is found, it returns to All books with its reading data and notes." });
    modal.contentEl.createEl("p", { text: "If the file is still absent, it remains here and the recovery window continues when scans are available." });
    new import_obsidian6.Setting(modal.contentEl).addButton((button) => button.setButtonText("Cancel").onClick(() => modal.close())).addButton((button) => button.setButtonText("Restore and check").setCta().onClick(async () => {
      button.setDisabled(true);
      await this.plugin.run(async () => {
        await this.plugin.refresh();
        modal.close();
      });
      button.setDisabled(false);
    }));
    modal.open();
  }
  removeMissingDialog(book) {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Remove permanently?");
    modal.contentEl.createEl("p", { text: this.title(book) + " will be removed from the library catalog now. The original PDF, notes, personal metadata, and reading history are kept." });
    new import_obsidian6.Setting(modal.contentEl).addButton((button) => button.setButtonText("Cancel").onClick(() => modal.close())).addButton((button) => button.setButtonText("Remove permanently").setWarning().onClick(async () => {
      button.setDisabled(true);
      await this.plugin.run(async () => {
        await this.plugin.removeMissingBook(book);
        modal.close();
      });
      button.setDisabled(false);
    }));
    modal.open();
  }
  async markFinished(book) {
    const { conflict: conflict2, current, heads } = this.readProgress(book);
    if (conflict2) this.showBookProgress(book);
    else if (!current?.completed) await this.plugin.record(book, current?.page ?? 1, true, heads);
  }
  readProgress(book) {
    return readingProgress(this.plugin.storage.progress().get(book.id) ?? [], book.pageCount);
  }
  resetProgressDialog(book, progress) {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Reset reading progress?");
    modal.contentEl.createEl("p", { text: this.title(book) + " will return to page 1." });
    new import_obsidian6.Setting(modal.contentEl).addButton((button) => button.setButtonText("Cancel").onClick(() => modal.close())).addButton((button) => button.setButtonText("Reset progress").setWarning().onClick(async () => {
      button.setDisabled(true);
      await this.plugin.run(async () => {
        const { heads } = this.readProgress(book);
        if (heads.length !== 1 || heads[0].id !== progress.id) {
          modal.close();
          this.showBookProgress(book);
          return;
        }
        await this.plugin.record(book, 1, false, heads);
        modal.close();
      });
      button.setDisabled(false);
    }));
    modal.open();
  }
  deleteDialog(book) {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Delete from library?");
    modal.contentEl.createEl("p", {
      text: "Hide \u201C" + this.title(book) + "\u201D from your library and remove its library PDF reference. The original PDF, notes, and reading progress are kept."
    });
    new import_obsidian6.Setting(modal.contentEl).addButton((button) => button.setButtonText("Cancel").onClick(() => modal.close())).addButton((button) => button.setButtonText("Delete from library").setWarning().onClick(async () => {
      button.setDisabled(true);
      await this.plugin.run(async () => {
        await this.plugin.deleteFromLibrary(book);
        modal.close();
      });
      button.setDisabled(false);
    }));
    modal.open();
  }
  renderCover(parent, book) {
    const cover = parent.createEl("span", { cls: "ol-cover", attr: { "aria-hidden": "true" } });
    (0, import_obsidian6.setIcon)(cover, "file-text");
    cover.createSpan({ text: "PDF" });
    const page = this.personals.get(book.id)?.coverPage;
    const selectedPage = page && book.pageCount && page <= book.pageCount ? page : void 0;
    const src = selectedPage ? book.readUrl.replace(/\/file$/, "/cover?page=" + selectedPage) : book.coverUrl;
    if (!src) return;
    const image = cover.createEl("img", { attr: { loading: "lazy", alt: "", src } });
    const markLoaded = () => cover.addClass("ol-cover-loaded");
    image.addEventListener("load", markLoaded);
    if (image.complete && image.naturalWidth > 0) markLoaded();
    image.addEventListener("error", () => {
      cover.classList.remove("ol-cover-loaded");
      if (selectedPage && book.coverUrl && image.getAttribute("src") !== book.coverUrl) image.src = book.coverUrl;
      else image.remove();
    });
  }
  async continue(book, side = false) {
    const { conflict: conflict2, current } = this.progressFor(book);
    if (conflict2) this.showBookProgress(book);
    else await this.plugin.openBook(book, current?.page, side);
  }
  button(parent, text, action) {
    const button = parent.createEl("button", { text });
    button.addEventListener("click", () => void this.plugin.run(async () => action()));
    return button;
  }
  iconButton(parent, label, icon, action) {
    const button = this.button(parent, "", action);
    button.addClass("clickable-icon", "ol-icon-button");
    button.setAttribute("aria-label", label);
    (0, import_obsidian6.setTooltip)(button, label);
    (0, import_obsidian6.setIcon)(button, icon);
    return button;
  }
  connection() {
    const source = this.plugin.localFolder || this.plugin.origin;
    if (!source) return this.configure();
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Library connection");
    const info = modal.contentEl.createDiv("ol-connection-info");
    const status = info.createDiv({ cls: "ol-connection-state", attr: { role: "status" } });
    const details = info.createEl("dl");
    const detail = (label) => {
      const row = details.createDiv();
      row.createEl("dt", { text: label });
      return row.createEl("dd");
    };
    const address = detail("Source");
    const count = detail("Books");
    const updated = detail("Last refreshed");
    const error = info.createDiv({ cls: "ol-connection-error", attr: { role: "alert" } });
    const showStatus = () => {
      status.setText(this.plugin.connected ? "Connected" : "Unavailable");
      status.dataset.connected = String(this.plugin.connected);
      address.setText(this.plugin.localFolder || this.plugin.origin);
      count.setText(String(this.books.length));
      updated.setText(this.plugin.lastRefresh?.toLocaleString() ?? "Not refreshed this session");
      error.setText(this.plugin.error);
    };
    showStatus();
    const actions = modal.contentEl.createDiv("ol-toolbar");
    const retry = this.button(actions, "Reconnect", async () => {
      retry.disabled = true;
      status.setText("Refreshing library...");
      status.dataset.connected = "false";
      error.setText("");
      try {
        await this.plugin.refresh();
      } finally {
        showStatus();
        retry.disabled = false;
      }
    });
    this.button(actions, "Configure library", () => {
      modal.close();
      this.configure();
    });
    modal.open();
  }
  configure() {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Library source");
    modal.modalEl.addClass("ol-source-modal");
    (0, import_obsidian6.setIcon)(modal.titleEl.createSpan({ attr: { "aria-hidden": "true" } }), "database");
    const close = modal.modalEl.createEl("button", {
      cls: "ol-source-close",
      attr: { type: "button", "aria-label": "Close library source" }
    });
    (0, import_obsidian6.setIcon)(close, "x");
    close.addEventListener("click", () => modal.close());
    renderLibrarySourceSettings(modal.contentEl, this.plugin, () => modal.close());
    modal.open();
  }
  folderDialog(book) {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Book study folder");
    let path = this.personals.get(book.id)?.folder ?? "";
    new import_obsidian6.Setting(modal.contentEl).setName("Vault folder").setDesc("Creates Files for the PDF reference and Notes for the book record and new study notes.").addText((text) => text.setValue(path).setPlaceholder("Studies/Software Engineering/Book").onChange((value) => {
      path = value;
    }));
    new import_obsidian6.Setting(modal.contentEl).addButton((button) => button.setButtonText("Link folder").setCta().onClick(async () => {
      button.setDisabled(true);
      await this.plugin.run(async () => {
        await this.plugin.linkFolder(book, path);
        modal.close();
      });
      button.setDisabled(false);
    }));
    modal.open();
  }
  coverDialog(book) {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Cover page");
    let value = String(this.personals.get(book.id)?.coverPage ?? 1);
    new import_obsidian6.Setting(modal.contentEl).setName("PDF page").setDesc("Use 1 to return to the first page. A custom cover image on the server takes priority.").addText((text) => {
      text.inputEl.type = "number";
      text.inputEl.min = "1";
      text.inputEl.max = String(book.pageCount);
      text.setValue(value).onChange((next) => {
        value = next;
      });
    });
    new import_obsidian6.Setting(modal.contentEl).addButton((button) => button.setButtonText("Save cover").setCta().onClick(async () => {
      button.setDisabled(true);
      await this.plugin.run(async () => {
        const coverPage = Number(value);
        if (!Number.isSafeInteger(coverPage) || coverPage < 1 || coverPage > (book.pageCount ?? 0)) {
          throw new Error("Enter a page between 1 and " + book.pageCount + ".");
        }
        await this.plugin.personalize(book, { coverPage: coverPage > 1 ? coverPage : void 0 });
        modal.close();
      });
      button.setDisabled(false);
    }));
    modal.open();
  }
  studyNoteDialog(book, returnFocus) {
    const modal = new import_obsidian6.Modal(this.app);
    let focusTransferred = false;
    if (returnFocus) {
      const onClose = modal.onClose.bind(modal);
      modal.onClose = () => {
        onClose();
        if (!focusTransferred) returnFocus.focus();
      };
    }
    modal.setTitle("New note");
    let name = "";
    const canSplit = !import_obsidian6.Platform.isMobile && book.availability === "available";
    const actionLabel = canSplit ? "Create and study" : "Create note";
    const creatingLabel = canSplit ? "Creating and opening\u2026" : "Creating note\u2026";
    let saved;
    let pending = false;
    let field;
    let submit;
    const create = async () => {
      if (pending) return;
      pending = true;
      field.disabled = true;
      const openingOnly = saved !== void 0;
      const waitingLabel = openingOnly ? "Opening note?" : creatingLabel;
      submit.disabled = true;
      submit.empty();
      (0, import_obsidian6.setIcon)(submit.createSpan({ cls: "ol-study-note-spinner", attr: { "aria-hidden": "true" } }), "loader-circle");
      submit.createSpan({ text: waitingLabel });
      status.setText(waitingLabel);
      try {
        await this.plugin.run(async () => {
          saved ?? (saved = await this.plugin.createStudyNote(book, name));
          await this.plugin.openStudyNote(saved, openingOnly ? void 0 : book, this.progressFor(book).current?.page);
          focusTransferred = true;
          modal.close();
        });
      } finally {
        pending = false;
        field.disabled = saved !== void 0;
        submit.disabled = false;
        submit.setText(saved ? "Open saved note" : actionLabel);
        status.setText(saved ? "Note saved at " + saved.path + "." : "");
      }
    };
    new import_obsidian6.Setting(modal.contentEl).setName("Filename").addText((text) => {
      field = text.inputEl;
      field.setAttribute("aria-label", "Filename");
      text.setPlaceholder("Chapter 1").onChange((value) => {
        name = value;
      });
      field.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        void create();
      });
    });
    new import_obsidian6.Setting(modal.contentEl).addButton((button) => {
      submit = button.buttonEl;
      button.setButtonText(actionLabel).setCta().onClick(create);
    });
    const status = modal.contentEl.createDiv({ cls: "ol-study-note-status", attr: { role: "status" } });
    modal.open();
    field.focus();
  }
  showBookProgress(book) {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Reading progress for " + this.title(book));
    const { heads, conflict: conflict2, current } = this.readProgress(book);
    if (conflict2) {
      modal.contentEl.createEl("p", { text: "Choose which reading update to keep." });
      for (const head of heads) {
        const date = new Date(head.updatedAt).toLocaleString();
        this.button(modal.contentEl, "Page " + head.page + (head.completed ? " \xB7 Completed" : "") + " \xB7 " + head.deviceId.slice(0, 8) + " \xB7 " + date, async () => {
          await this.plugin.record(book, head.page, head.completed, heads);
          modal.close();
        });
      }
    } else {
      let value = String(current?.page ?? 1);
      let complete = current?.completed ?? false;
      if (current) modal.contentEl.createEl("p", {
        text: "Last confirmed on " + new Date(current.updatedAt).toLocaleString()
      });
      new import_obsidian6.Setting(modal.contentEl).setName("Last confirmed page").addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.setValue(value).onChange((next) => {
          value = next;
        });
      });
      new import_obsidian6.Setting(modal.contentEl).setName("Completed").addToggle((toggle) => toggle.setValue(complete).onChange((next) => {
        complete = next;
      }));
      new import_obsidian6.Setting(modal.contentEl).addButton((button) => button.setButtonText("Save progress").setCta().onClick(async () => {
        button.setDisabled(true);
        await this.plugin.run(async () => {
          await this.plugin.record(book, Number(value), complete, heads);
          modal.close();
        });
        button.setDisabled(false);
      }));
    }
    modal.open();
  }
  async showBookDetails(book) {
    const workspace = this.app.workspace;
    const request = ++this.detailsRequest;
    const leaf = import_obsidian6.Platform.isMobile ? void 0 : workspace.getLeavesOfType(DETAILS_VIEW)[0] ?? workspace.getRightLeaf(false);
    if (leaf) {
      if (leaf.view.getViewType() !== DETAILS_VIEW) await leaf.setViewState({ type: DETAILS_VIEW });
      if (request !== this.detailsRequest) return;
      if (leaf.view instanceof BookDetailsView) {
        this.details = { bookId: book.id, view: leaf.view };
        this.renderDetails(leaf.view.contentEl, book, () => leaf.detach());
        await workspace.revealLeaf(leaf);
        return;
      }
    }
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Book details");
    modal.modalEl.addClass("ol-details-modal");
    this.renderDetails(modal.contentEl, book, () => modal.close(), true);
    modal.open();
  }
  renderDetails(content, book, close, inModal = false) {
    content.empty();
    content.addClass("ol-book-details");
    const header = content.createDiv("ol-toolbar ol-detail-header");
    if (!inModal) header.createEl("h3", { text: "Book details" });
    const menu = this.iconButton(header, "Book options", "ellipsis", () => this.showMenu(menu, book));
    if (!inModal) this.iconButton(header, "Close book details", "x", close);
    const hero = content.createDiv("ol-detail-hero");
    this.renderCover(hero, book);
    const info = hero.createDiv();
    info.createEl("h4", { text: this.title(book) });
    if (book.author) info.createDiv({ text: book.author, cls: "ol-secondary" });
    const badges = info.createDiv("ol-detail-badges");
    for (const tag of [this.categoryFor(book), "PDF"]) badges.createSpan({ text: tag });
    const progress = content.createDiv("ol-detail-section");
    progress.createEl("h4", { text: "Reading progress" });
    this.renderProgress(progress, book, false);
    const { current, conflict: conflict2, status } = this.progressFor(book);
    if (current) progress.createDiv({ text: "Current page: " + current.page, cls: "ol-secondary" });
    const reading = this.button(
      progress,
      current ? "Continue reading" : conflict2 ? "Resolve progress" : "Open book",
      async () => {
        if (this.progressFor(book).conflict) {
          if (inModal) close();
          this.showBookProgress(book);
        } else {
          await this.continue(book);
          if (inModal) close();
        }
      }
    );
    reading.addClass("mod-cta", "ol-detail-read");
    reading.disabled = book.availability === "missing";
    const notes = content.createDiv("ol-detail-section");
    notes.createEl("h4", { text: "Study notes" });
    for (const [index, file] of this.plugin.storage.studyNotes(book).entries()) {
      const row = this.button(notes, "", async () => {
        await this.app.workspace.getLeaf("tab").openFile(file);
        if (inModal) close();
      });
      row.addClass("ol-note-link");
      (0, import_obsidian6.setIcon)(row.createSpan({ attr: { "aria-hidden": "true" } }), "notebook-pen");
      const label = row.createSpan();
      label.createSpan({ text: file.basename });
      label.createSpan({ text: index === 0 ? "Book record" : "Study note", cls: "ol-secondary" });
      (0, import_obsidian6.setIcon)(row.createSpan({ attr: { "aria-hidden": "true" } }), "chevron-right");
    }
    this.button(notes, "+ Create study note", () => {
      if (inModal) close();
      this.studyNoteDialog(book);
    }).addClass("ol-note-create");
    const metadata = content.createDiv("ol-detail-section");
    metadata.createEl("h4", { text: "Reading information" });
    const list = metadata.createEl("dl", { cls: "ol-detail-grid" });
    for (const [label, value] of [
      ["Source", book.source === "local" ? "Local folder" : "Remote server"],
      ["Status", book.availability === "missing" ? "Unavailable" : status === "reading" ? "Reading" : status === "done" ? "Finished" : "Not started"],
      ["Format", "PDF"],
      ["Pages", book.pageCount?.toLocaleString() ?? "Unknown"],
      ["Size", (book.sizeBytes / 1048576).toLocaleString(void 0, { maximumFractionDigits: 2 }) + " MiB"],
      ["Study folder", this.personals.get(book.id)?.folder ?? "Not linked"]
    ]) {
      const item = list.createDiv("ol-detail-item");
      item.createEl("dt", { text: label });
      item.createEl("dd", { text: value });
    }
  }
  editMetadata(book) {
    const modal = new import_obsidian6.Modal(this.app);
    modal.setTitle("Edit metadata");
    const edit = modal.contentEl;
    const personal = this.personals.get(book.id);
    let title = personal?.customTitle ?? "";
    let category = personal?.customCategory ?? "";
    new import_obsidian6.Setting(edit).setName("Custom title").addText((text) => text.setPlaceholder(book.title).setValue(title).onChange((value) => {
      title = value;
    }));
    new import_obsidian6.Setting(edit).setName("Custom category").addText((text) => text.setPlaceholder(book.category).setValue(category).onChange((value) => {
      category = value;
    }));
    new import_obsidian6.Setting(edit).addButton((button) => button.setButtonText("Save changes").onClick(() => this.plugin.run(async () => {
      await this.plugin.personalize(book, { customTitle: title.trim(), customCategory: category.trim() });
      modal.close();
    })));
    modal.open();
  }
};
function chooseVaultPath(plugin, folders2, onSelect, onClose) {
  const options = folders2 ? plugin.app.vault.getAllFolders() : plugin.app.vault.getMarkdownFiles();
  const paths = options.map((file) => file.path).sort(collator.compare);
  const picker = new class extends import_obsidian6.SuggestModal {
    getSuggestions(query) {
      return paths.filter((path) => normalize(path).includes(normalize(query.trim())));
    }
    renderSuggestion(path, el) {
      el.setText(path);
    }
    onChooseSuggestion(path) {
      onSelect(path);
    }
    onClose() {
      super.onClose();
      onClose?.();
    }
  }(plugin.app);
  picker.setPlaceholder(folders2 ? "Search vault folders..." : "Search Markdown files...");
  picker.open();
}
function confirmDataMove(plugin, from, to, existing) {
  return new Promise((resolve) => {
    const modal = new import_obsidian6.Modal(plugin.app);
    modal.setTitle(existing ? "Use existing library?" : "Move library data?");
    modal.contentEl.createEl("p", { text: "Current folder: " + from + "/" });
    modal.contentEl.createEl("p", { text: "Selected folder: " + to + "/" });
    const description = existing ? "Load the library in the selected folder." + (existing.sourceHasData ? " Both folders contain library data. Files in the current folder will stay there." : "") : "Pause Fast Note Sync on all devices before moving the data.";
    modal.contentEl.createEl("p", { text: description });
    new import_obsidian6.Setting(modal.contentEl).addButton((button) => button.setButtonText("Cancel").onClick(() => modal.close())).addButton((button) => button.setButtonText(existing ? "Use existing library" : "Move data").setCta().onClick(() => {
      resolve(true);
      modal.close();
    }));
    modal.onClose = () => resolve(false);
    modal.open();
  });
}
function renderDataStorage(settings, plugin) {
  const group = settingsGroup2(settings, "Data storage", "database");
  const row = new import_obsidian6.Setting(group).setName("Library data folder").setDesc("Stores catalog, progress, and PDF references.");
  const feedback = group.createDiv({ cls: "ol-data-error", attr: { role: "status" } });
  let field;
  let browse;
  let busy = false;
  let picking = false;
  let lastSubmitted = plugin.storage.root;
  const update = () => {
    const pending = plugin.dataMigration;
    field.disabled = browse.disabled = busy || !!pending;
    resume.hidden = !pending;
    resume.disabled = busy;
    if (pending) field.value = pending.to;
  };
  const submit = async (path, explicit = false) => {
    if (busy || !explicit && path === lastSubmitted) return;
    busy = true;
    lastSubmitted = path;
    feedback.setText("");
    field.removeAttribute("aria-invalid");
    update();
    try {
      await plugin.changeDataFolder(path, (from, to, existing) => confirmDataMove(plugin, from, to, existing));
      field.value = lastSubmitted = plugin.storage.root;
    } catch (error) {
      field.setAttribute("aria-invalid", "true");
      feedback.setText(error instanceof Error ? error.message : "Could not change the library data folder.");
    } finally {
      busy = false;
      update();
    }
  };
  row.addText((input) => {
    input.setValue(plugin.storage.root);
    field = input.inputEl;
    field.setAttribute("aria-label", "Library data folder");
    field.addEventListener("input", () => {
      field.removeAttribute("aria-invalid");
      feedback.setText("");
      lastSubmitted = plugin.storage.root;
    });
    field.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      if (!event.repeat) void submit(field.value, field.getAttribute("aria-invalid") === "true");
    });
    field.addEventListener("blur", (event) => {
      if (!picking && !plugin.dataMigration && event.relatedTarget !== browse) void submit(field.value);
    });
  });
  browse = row.controlEl.createEl("button", {
    cls: "ol-settings-icon",
    attr: { type: "button", "aria-label": "Select library data folder" }
  });
  (0, import_obsidian6.setIcon)(browse, "folder");
  (0, import_obsidian6.setTooltip)(browse, "Select library data folder");
  browse.addEventListener("pointerdown", (event) => {
    if (field === field.ownerDocument.activeElement) event.preventDefault();
  });
  browse.addEventListener("blur", () => {
    if (!picking && !plugin.dataMigration) void submit(field.value);
  });
  browse.addEventListener("click", () => {
    picking = true;
    chooseVaultPath(plugin, true, (selected) => {
      field.value = selected;
      void submit(selected, true);
    }, () => {
      picking = false;
    });
  });
  const resume = row.controlEl.createEl("button", { text: "Resume move", cls: "ol-data-resume", attr: { type: "button" } });
  resume.addEventListener("click", () => {
    if (plugin.dataMigration) void submit(plugin.dataMigration.to, true);
  });
  update();
}
function settingsGroup2(parent, title, icon) {
  const section = parent.createEl("section", { cls: "ol-settings-section" });
  if (title && icon) {
    const heading = section.createEl("h3");
    (0, import_obsidian6.setIcon)(heading.createSpan({ attr: { "aria-hidden": "true" } }), icon);
    heading.createSpan({ text: title });
  }
  return section.createDiv("ol-settings-group");
}
function addSourceIcon2(parent, icon, cls) {
  const el = parent.createSpan({ cls, attr: { "aria-hidden": "true" } });
  (0, import_obsidian6.setIcon)(el, icon);
  return el;
}
function renderLibrarySettings(container, plugin, onSuccess) {
  const settings = container.createDiv(onSuccess ? "ol-settings ol-settings-quick" : "ol-settings ol-settings-page");
  if (onSuccess) settings.createDiv({
    cls: "ol-source-description",
    text: "Manage where your library books are stored."
  });
  if (!onSuccess) {
    const header = settings.createEl("header");
    header.createEl("h2", { text: "Folio Shelf" });
    header.createDiv({ text: "Manage your books, reading preferences and study notes.", cls: "ol-secondary" });
  }
  const source = settingsGroup2(settings, onSuccess ? void 0 : "Library source", "server");
  let localPath = plugin.localFolder;
  let serverAddress = plugin.origin;
  let sourceType = localPath && import_obsidian6.Platform.isDesktopApp ? "local" : serverAddress ? "server" : "";
  const location = new import_obsidian6.Setting(source).setName("Storage location");
  location.settingEl.addClass("ol-storage-location");
  const fields = source.createDiv("ol-source-fields ol-settings-divider");
  const renderSource = () => {
    location.setDesc(sourceType === "local" ? "Read PDFs from a local or shared folder this computer can access." : sourceType === "server" || import_obsidian6.Platform.isMobile ? "Connect to your library over private HTTPS." : "Choose a local folder or connect to a remote server.");
    fields.empty();
    if (!sourceType) return;
    const local = sourceType === "local";
    const row = new import_obsidian6.Setting(fields).setName(local ? "PDF folder" : "Server address").setDesc(local ? "Enter an absolute path, such as C:\\Books or \\\\files.home\\shares\\books." : "Enter the private HTTPS address of your library server.");
    row.settingEl.addClass("ol-source-setting");
    row.addText((input) => {
      if (onSuccess) {
        addSourceIcon2(row.controlEl, local ? "folder" : "link", "ol-source-field-icon");
        row.settingEl.appendChild(row.descEl);
      }
      input.setPlaceholder(local ? "C:\\Books" : "https://library.example.ts.net").setValue(local ? localPath : serverAddress);
      input.inputEl.type = "text";
      if (!local) input.inputEl.inputMode = "url";
      input.inputEl.spellcheck = false;
      input.inputEl.setAttribute("aria-label", local ? "PDF folder" : "Server address");
      const actions = fields.createDiv("ol-settings-actions ol-settings-divider");
      const status = actions.createDiv({ cls: "ol-source-status", attr: { role: "status" } });
      const statusIcon = onSuccess ? addSourceIcon2(status, "circle-minus", "ol-source-status-icon") : void 0;
      const statusCopy = onSuccess ? status.createDiv("ol-source-status-copy") : void 0;
      const statusTitle = statusCopy?.createDiv("ol-source-status-title");
      const statusDetail = statusCopy?.createDiv("ol-source-status-detail");
      const setState = (state, message, detail = "", icon = "circle-alert") => {
        status.dataset.state = state;
        actions.dataset.state = state;
        if (statusIcon && statusTitle && statusDetail) {
          (0, import_obsidian6.setIcon)(statusIcon, icon);
          statusTitle.setText(message);
          statusDetail.setText(detail);
        } else status.setText(message);
      };
      const serverOrigin = (value) => {
        if (/^(?:smb:\/\/|\\\\|\/\/)/i.test(value.trim())) {
          throw new Error(import_obsidian6.Platform.isMobile ? "Your Linux server needs access to the shared folder. Enter the server\u2019s private HTTPS address here." : "Choose Local folder to use this shared folder directly, or enter your server\u2019s private HTTPS address.");
        }
        try {
          return endpoint(value);
        } catch {
          throw new Error("Enter a valid HTTPS server address.");
        }
      };
      const show = () => {
        input.inputEl.setAttribute("aria-invalid", "false");
        const value = input.getValue();
        let active = local && Boolean(plugin.localFolder) && value === plugin.localFolder;
        if (!local && value.trim()) {
          try {
            const origin = serverOrigin(value);
            active = !plugin.localFolder && origin === plugin.origin;
          } catch (error) {
            input.inputEl.setAttribute("aria-invalid", "true");
            setState("error", error.message);
            return;
          }
        }
        if (!active) return setState("idle", local ? "Folder not scanned" : "Connection not tested", "", "circle-minus");
        const count = plugin.books.length;
        if (plugin.error) return setState(plugin.connected ? "warning" : "error", plugin.error);
        if (plugin.connected) {
          const books = count + (count === 1 ? " book" : " books");
          return onSuccess ? setState("connected", "Connected", books + " available", "circle-check") : setState("connected", "Connected \xB7 " + books);
        }
        setState("error", "Unavailable");
      };
      input.onChange((value) => {
        if (local) localPath = value;
        else serverAddress = value;
        show();
      });
      show();
      const action = actions.createEl("button", { text: local ? "Load books" : "Test connection" });
      if (onSuccess) action.prepend(addSourceIcon2(action, "refresh-cw", "ol-source-action-icon"));
      action.addEventListener("click", async () => {
        action.disabled = true;
        setSourceDisabled(true);
        input.setDisabled(true);
        setState("busy", local ? "Scanning folder..." : "Testing connection...", "", "clock");
        try {
          if (local) {
            await plugin.useLocalFolder(input.getValue());
            localPath = plugin.localFolder;
            input.setValue(localPath);
          } else {
            await plugin.connect(serverOrigin(input.getValue()));
            serverAddress = plugin.origin;
            input.setValue(serverAddress);
          }
          show();
          if (!plugin.error) onSuccess?.();
        } catch (error) {
          setState(
            error instanceof CatalogPendingError ? "warning" : "error",
            error instanceof Error ? error.message : "Could not set up the library source."
          );
        } finally {
          action.disabled = false;
          setSourceDisabled(false);
          input.setDisabled(false);
        }
      });
    });
    if (!local) {
      const guide = fields.createEl("details", { cls: "ol-server-guide" });
      const summary = guide.createEl("summary");
      for (const icon of onSuccess ? ["book-open"] : ["chevron-right", "chevron-down"]) {
        (0, import_obsidian6.setIcon)(summary.createSpan({ cls: "ol-guide-" + icon, attr: { "aria-hidden": "true" } }), icon);
      }
      summary.createSpan({ text: "Server setup guide" });
      if (onSuccess) addSourceIcon2(summary, "chevron-right", "ol-source-chevron");
      const steps = guide.createEl("ol");
      steps.createEl("li", { text: "On a Linux computer with access to your PDFs, follow the installation guide to start the library server." });
      steps.createEl("li", { text: "Use Tailscale Serve or an existing private HTTPS proxy to reach the server from this device." });
      steps.createEl("li", { text: "Paste the private HTTPS address above and select Test connection." });
      guide.createEl("a", { text: "Read the full server setup guide", href: "https://github.com/Klawns/folio-shelf/blob/main/docs/server-setup.md" });
    }
  };
  const options = [];
  options.push(["local", import_obsidian6.Platform.isDesktopApp ? "Local folder" : "Local folder (Desktop only)"]);
  options.push(["server", "Remote server"]);
  const sourceIcon = () => sourceType === "local" ? "folder" : "server";
  const changeSource = (value) => {
    sourceType = value;
    renderSource();
  };
  let setSourceDisabled;
  if (import_obsidian6.Platform.isDesktopApp) {
    const button = location.controlEl.createEl("button", {
      cls: onSuccess ? "ol-source-select" : "ol-filter-button",
      attr: { type: "button", "aria-haspopup": "menu", "aria-expanded": "false" }
    });
    const icon = onSuccess ? addSourceIcon2(button, sourceIcon(), "ol-source-field-icon") : void 0;
    const label = button.createSpan();
    addSourceIcon2(button, "chevron-down", "ol-source-chevron");
    const updateButton = () => {
      const text = options.find(([value]) => value === sourceType)?.[1] ?? "Choose a source";
      label.setText(text);
      button.setAttribute("aria-label", "Storage location: " + text);
      if (icon) (0, import_obsidian6.setIcon)(icon, sourceIcon());
    };
    updateButton();
    button.addEventListener("click", () => showChoiceMenu2(button, options, sourceType, (value) => {
      if (value === sourceType) return;
      changeSource(value);
      updateButton();
    }));
    setSourceDisabled = (disabled) => {
      button.disabled = disabled;
    };
  } else {
    location.addDropdown((selector) => {
      const icon = onSuccess ? addSourceIcon2(location.controlEl, sourceIcon(), "ol-source-field-icon") : void 0;
      if (onSuccess) addSourceIcon2(location.controlEl, "chevron-down", "ol-source-chevron");
      selector.addOption("", "Choose a source");
      for (const [value, label] of options) selector.addOption(value, label);
      selector.setValue(sourceType);
      selector.selectEl.options[0].disabled = true;
      selector.selectEl.options[1].disabled = true;
      selector.selectEl.setAttribute("aria-label", "Storage location");
      selector.onChange((value) => {
        if (value !== "server") return;
        changeSource(value);
        if (icon) (0, import_obsidian6.setIcon)(icon, sourceIcon());
      });
      setSourceDisabled = (disabled) => {
        selector.setDisabled(disabled);
      };
    });
  }
  renderSource();
  if (onSuccess) return;
  renderDataStorage(settings, plugin);
  const notes = settingsGroup2(settings, "Study notes", "notebook-pen");
  const appearance = settingsGroup2(settings, "Appearance", "palette");
  const feedback = settings.createDiv({ cls: "ol-secondary", attr: { role: "status" } });
  let timer;
  const save = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      void plugin.saveSettings().then(() => feedback.setText(""), (error) => feedback.setText(
        error instanceof Error ? error.message : "Could not save preferences."
      ));
    }, 300);
  };
  new import_obsidian6.Setting(notes).setName("Notes folder").setDesc("Location for new study notes.").addText((input) => {
    input.setValue(plugin.studyRoot).onChange((value) => {
      try {
        plugin.studyRoot = studyFolder(value, plugin.storage.root);
        feedback.setText("");
        save();
      } catch (error) {
        feedback.setText(error instanceof Error ? error.message : "Enter a vault folder.");
      }
    });
    input.inputEl.setAttribute("aria-label", "Notes folder");
    const browse = input.inputEl.parentElement?.createEl("button", { attr: { "aria-label": "Select notes folder" } });
    if (!browse) return;
    browse.addClass("ol-settings-icon");
    (0, import_obsidian6.setIcon)(browse, "folder");
    (0, import_obsidian6.setTooltip)(browse, "Select notes folder");
    browse.addEventListener("click", () => chooseVaultPath(plugin, true, (path) => {
      try {
        plugin.studyRoot = studyFolder(path, plugin.storage.root);
      } catch (error) {
        feedback.setText(error instanceof Error ? error.message : "Enter a vault folder.");
        return;
      }
      input.setValue(path);
      save();
    }));
  });
  const template = new import_obsidian6.Setting(notes).setName("Note template").setDesc("Optional Markdown template.");
  template.settingEl.addClass("ol-settings-divider");
  template.addButton((select) => {
    select.buttonEl.addClass("ol-template-select");
    const clear = select.buttonEl.parentElement?.createEl("button", {
      cls: "ol-settings-icon",
      attr: { "aria-label": "Clear note template" }
    });
    if (clear) {
      (0, import_obsidian6.setIcon)(clear, "x");
      (0, import_obsidian6.setTooltip)(clear, "Clear note template");
      clear.addEventListener("click", () => {
        plugin.studyTemplate = "";
        update();
        select.buttonEl.focus();
        save();
      });
    }
    const update = () => {
      select.setButtonText(plugin.studyTemplate || "Select a template");
      select.buttonEl.title = plugin.studyTemplate;
      if (clear) clear.hidden = !plugin.studyTemplate;
    };
    update();
    select.onClick(() => chooseVaultPath(plugin, false, (path) => {
      plugin.studyTemplate = path;
      update();
      save();
    }));
  });
  const changeAppearance = () => {
    plugin.redraw();
    save();
  };
  const layout = new import_obsidian6.Setting(appearance).setName("Default view").setDesc("How books are displayed.");
  const segments = layout.controlEl.createDiv({ cls: "ol-layout-segments", attr: { role: "group", "aria-label": "Default view" } });
  const choices = /* @__PURE__ */ new Map();
  const sync = () => {
    for (const [value, button] of choices) button.setAttribute("aria-pressed", String(value === plugin.appearance.layout));
  };
  for (const [value, label, icon] of [["grid", "Grid", "layout-grid"], ["list", "List", "list"]]) {
    const button = segments.createEl("button");
    (0, import_obsidian6.setIcon)(button.createSpan({ attr: { "aria-hidden": "true" } }), icon);
    button.createSpan({ text: label });
    choices.set(value, button);
    button.addEventListener("click", () => {
      plugin.appearance.layout = value;
      sync();
      changeAppearance();
    });
  }
  sync();
  const coverSize = new import_obsidian6.Setting(appearance).setName("Cover size").setDesc("Adjust the size of book covers.");
  coverSize.settingEl.addClass("ol-settings-divider");
  const sizeLabel = coverSize.controlEl.createSpan({ cls: "ol-cover-size-value", text: plugin.appearance.coverSize + "px" });
  coverSize.addSlider((slider) => {
    slider.sliderEl.setAttribute("aria-label", "Cover size");
    slider.sliderEl.addClass("ol-cover-size-slider");
    slider.setLimits(110, 220, 5).setValue(plugin.appearance.coverSize).setDynamicTooltip().onChange((value) => {
      plugin.appearance.coverSize = value;
      sizeLabel.setText(value + "px");
      changeAppearance();
    });
  });
  const progress = new import_obsidian6.Setting(appearance).setName("Show reading progress").setDesc("Display progress below book covers.");
  progress.settingEl.addClass("ol-settings-divider");
  progress.addToggle((toggle) => {
    toggle.toggleEl.setAttribute("aria-label", "Show reading progress");
    toggle.setValue(plugin.appearance.showProgress).onChange((value) => {
      plugin.appearance.showProgress = value;
      changeAppearance();
    });
  });
}

// local-typescript:src/pdf-plus.ts
var PDFPlusAdapter = class {
  constructor(readLibrary = () => window.pdfPlus?.lib) {
    this.readLibrary = readLibrary;
  }
  observe(path) {
    const library = this.readLibrary();
    if (library?.getPDFView?.(true)?.file?.path !== path) return;
    const viewer = library.getPDFViewer?.(true);
    const page = viewer?.currentPageNumber;
    const document = viewer?.pdfDocument;
    if (!viewer || !document || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) return;
    return { viewer, document, page };
  }
};

// local-typescript:src/progress-capture.ts
init_model();
var SETTLE_TIME = 2e3;
function capturePage(previous, observation, heads, now) {
  const sameDocument = previous?.viewer === observation.viewer && previous.document === observation.document && previous.bookId === observation.bookId;
  if (!sameDocument || previous.page !== observation.page) {
    return {
      sample: {
        ...observation,
        since: now,
        handled: false,
        moved: sameDocument
      },
      save: false
    };
  }
  if (previous.handled || now - previous.since < SETTLE_TIME) return { sample: previous, save: false };
  const current = heads[0];
  const blocked = hasConflict(heads) || current?.completed || observation.page === (current?.page ?? 1) || !previous.moved && observation.page < (current?.page ?? 1);
  if (blocked) return { sample: { ...previous, handled: true }, save: false };
  return { sample: previous, save: true };
}

// local-typescript:src/main.ts
var LOCAL_FOLDER_KEY = "obsidian-library-local-folder";
var LOCAL_SCAN_INTERVAL_MS = 3e4;
var LibraryPlugin = class extends import_obsidian8.Plugin {
  constructor() {
    super(...arguments);
    __publicField(this, "storage");
    __publicField(this, "origin", "");
    __publicField(this, "localFolder", "");
    __publicField(this, "studyRoot", "");
    __publicField(this, "studyTemplate", "");
    __publicField(this, "appearance", { layout: "grid", coverSize: 150, showProgress: true });
    __publicField(this, "lastRefresh");
    __publicField(this, "addedAt", {});
    __publicField(this, "trackAdditions", false);
    __publicField(this, "settingsWrite", Promise.resolve());
    __publicField(this, "migrating", false);
    __publicField(this, "layoutReady", false);
    __publicField(this, "dataMigration");
    __publicField(this, "books", []);
    __publicField(this, "connected", false);
    __publicField(this, "error", "");
    __publicField(this, "busy", false);
    __publicField(this, "deviceId", "");
    __publicField(this, "stopped", false);
    __publicField(this, "refreshTask");
    __publicField(this, "changingSource", false);
    __publicField(this, "catalogIdentity");
    __publicField(this, "supersededVersions", /* @__PURE__ */ new Map());
    __publicField(this, "snapshotTask");
    __publicField(this, "snapshotSaved", false);
    __publicField(this, "reloadTimer");
    __publicField(this, "snapshotDirty", false);
    __publicField(this, "referencesDirty", false);
    __publicField(this, "generatingReferences", false);
    __publicField(this, "regenerateAgain", false);
    __publicField(this, "pageSample");
    __publicField(this, "savingViewerPage", false);
    __publicField(this, "pdfPlus", new PDFPlusAdapter());
  }
  async onload() {
    const settings = await this.loadData();
    this.dataMigration = pendingMigration(this.app);
    const root = this.dataMigration?.from ?? (typeof settings?.dataRoot === "string" ? studyFolder(settings.dataRoot) : void 0);
    this.storage = new LibraryStorage(this.app, root, this.dataMigration?.legacy ?? settings?.legacyDataLayout);
    this.studyRoot = this.storage.notesPath.slice(0, -1);
    const added = this.app.loadLocalStorage("obsidian-library-first-seen");
    if (added && typeof added === "object") {
      for (const [id, date] of Object.entries(added)) {
        if (idPattern.test(id) && typeof date === "number" && Number.isFinite(date)) this.addedAt[id] = date;
      }
    }
    this.trackAdditions = true;
    if (settings?.appearance?.layout === "list") this.appearance.layout = "list";
    const coverSize = settings?.appearance?.coverSize;
    if (typeof coverSize === "number" && coverSize >= 110 && coverSize <= 220) this.appearance.coverSize = coverSize;
    if (typeof settings?.appearance?.showProgress === "boolean") this.appearance.showProgress = settings.appearance.showProgress;
    if (typeof settings?.studyRoot === "string") {
      const legacyStudyRoot = LEGACY_ROOT + "/Notas";
      this.studyRoot = settings.studyRoot === legacyStudyRoot && this.storage.notesPath !== legacyStudyRoot + "/" ? this.storage.notesPath.slice(0, -1) : settings.studyRoot;
    }
    if (typeof settings?.studyTemplate === "string") this.studyTemplate = settings.studyTemplate;
    if (typeof settings?.origin === "string") {
      try {
        this.origin = endpoint(settings.origin);
      } catch {
        this.origin = "";
      }
    }
    const key = "obsidian-library-device-id";
    const stored = this.app.loadLocalStorage(key);
    this.deviceId = typeof stored === "string" && idPattern.test(stored) ? stored : crypto.randomUUID();
    this.app.saveLocalStorage(key, this.deviceId);
    const localFolder = this.app.loadLocalStorage(LOCAL_FOLDER_KEY);
    if (import_obsidian8.Platform.isDesktopApp && typeof localFolder === "string") this.localFolder = localFolder;
    if (this.dataMigration) {
      await this.run(() => this.changeDataFolder(this.dataMigration.to, async () => true));
    }
    this.registerView(VIEW, (leaf) => new LibraryView(leaf, this));
    this.registerView(DETAILS_VIEW, (leaf) => new BookDetailsView(leaf));
    this.addRibbonIcon("library", "Open library", () => void this.run(() => this.openLibrary()));
    this.addCommand({ id: "open-library", name: "Open library", callback: () => void this.run(() => this.openLibrary()) });
    this.addCommand({ id: "open-book-note", name: "Open notes for the current book", checkCallback: (checking) => {
      const book = this.activeBook();
      if (!book) return false;
      if (!checking) void this.run(() => this.openNote(book));
      return true;
    } });
    this.addCommand({ id: "confirm-page", name: "Confirm page for the current book", checkCallback: (checking) => {
      const book = this.activeBook();
      if (!book) return false;
      if (!checking) void this.run(async () => {
        const leaf = await this.libraryLeaf();
        if (leaf.view instanceof LibraryView) {
          await leaf.view.render();
          leaf.view.showBookProgress(book);
        }
      });
      return true;
    } });
    this.addSettingTab(new LibrarySettings(this));
    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      this.layoutReady = true;
      this.registerInterval(window.setInterval(() => void this.run(() => this.saveViewerPage()), 1e3));
      this.registerInterval(window.setInterval(() => this.refreshOpenLibrary(true), 3e4));
      this.registerInterval(window.setInterval(() => this.refreshOpenLibrary(false), 6e4));
      const update = (path) => {
        if (this.dataMigration || this.migrating || !path.startsWith(this.storage.statePath + "/")) return;
        this.snapshotDirty || (this.snapshotDirty = path === this.storage.snapshotPath);
        this.referencesDirty || (this.referencesDirty = path.startsWith(this.storage.personalPath) || this.storage.isDeletionMarker(path));
        window.clearTimeout(this.reloadTimer);
        this.reloadTimer = window.setTimeout(() => {
          if (this.migrating || this.dataMigration) return;
          const referencesDirty = this.referencesDirty;
          this.referencesDirty = false;
          void this.run(async () => {
            await this.flushSnapshot();
            try {
              if (referencesDirty) await this.storage.reconcileHiddenReferences(this.books);
            } finally {
              if (referencesDirty) void this.regenerateReferences();
              this.redraw();
            }
          });
        }, 150);
      };
      this.registerEvent(this.app.metadataCache.on("changed", (file) => update(file.path)));
      this.registerEvent(this.app.metadataCache.on("resolve", (file) => {
        if (!file.path.startsWith(this.storage.statePath + "/")) this.redrawDetails();
      }));
      this.registerEvent(this.app.vault.on("create", (file) => {
        if (this.storage.isDeletionMarker(file.path)) update(file.path);
      }));
      this.registerEvent(this.app.vault.on("delete", (file) => {
        update(file.path);
        if (file.path.endsWith(".md")) this.redrawDetails();
      }));
      this.registerEvent(this.app.vault.on("rename", (file, previous) => {
        update(previous);
        update(file.path);
        if (file.path.endsWith(".md")) this.redrawDetails();
      }));
      void this.run(async () => {
        this.snapshotDirty = true;
        await this.flushSnapshot();
        this.redraw();
        await this.refresh();
      });
    });
  }
  onunload() {
    this.stopped = true;
    window.clearTimeout(this.reloadTimer);
  }
  async run(action) {
    try {
      await action();
    } catch (error) {
      if (!this.stopped) new import_obsidian8.Notice(error instanceof Error ? error.message : "Could not complete the operation.");
    }
  }
  async loadSnapshot() {
    if (this.localFolder || this.dataMigration) return;
    try {
      const state = await this.storage.snapshot();
      if (this.stopped || this.localFolder || this.migrating || this.dataMigration) return;
      if (this.busy || this.changingSource) {
        this.snapshotDirty = true;
        return;
      }
      if (!state || this.origin && state.origin !== this.origin) {
        this.snapshotSaved = false;
        return;
      }
      if (!this.hasCatalog(state.origin, state.version) && (this.connected || this.supersededVersions.get(state.origin)?.has(state.version))) {
        this.snapshotSaved = false;
        return;
      }
      const changed = !this.hasCatalog(state.origin, state.version);
      this.applyCatalog(state.origin, state);
      this.snapshotSaved = true;
      await this.run(() => this.storage.reconcileHiddenReferences(state.books));
      if (changed) void this.regenerateReferences();
    } catch {
      if (!this.stopped) this.error = "Could not read the synced catalog.";
    }
  }
  flushSnapshot() {
    if (this.snapshotTask) return this.snapshotTask;
    if (!this.snapshotDirty || this.busy || this.changingSource || this.migrating || this.dataMigration) return Promise.resolve();
    this.snapshotDirty = false;
    this.snapshotTask = this.loadSnapshot().finally(() => {
      this.snapshotTask = void 0;
    });
    return this.snapshotTask.then(() => this.flushSnapshot());
  }
  hasCatalog(origin, version) {
    return this.catalogIdentity?.origin === origin && this.catalogIdentity.version === version;
  }
  setBooks(books) {
    this.books = books;
    if (!this.trackAdditions) return;
    const newBooks = books.filter((book) => this.addedAt[book.id] === void 0);
    if (!newBooks.length) return;
    const now = Date.now();
    for (const book of newBooks) this.addedAt[book.id] = now;
    this.app.saveLocalStorage("obsidian-library-first-seen", this.addedAt);
  }
  applyCatalog(origin, state) {
    if (this.hasCatalog(origin, state.version)) return;
    this.catalogIdentity = { origin, version: state.version };
    this.snapshotSaved = false;
    this.setBooks(state.books);
  }
  async regenerateReferences() {
    if (this.stopped || this.migrating || this.dataMigration) return;
    if (this.generatingReferences) {
      this.regenerateAgain = true;
      return;
    }
    this.generatingReferences = true;
    try {
      let source;
      let failed;
      do {
        this.regenerateAgain = false;
        source = this.books;
        failed = false;
        if (!source.length || this.localFolder) break;
        const personals = this.storage.personals();
        const hidden = this.storage.deletedBookIds();
        for (const [index, book] of source.entries()) {
          if (this.stopped || this.migrating || this.dataMigration || source !== this.books) break;
          if (book.source === "local" || book.availability === "missing" || hidden.has(book.id)) continue;
          try {
            await this.storage.ensureReference(book);
            const linked = this.storage.folderReference(personals.get(book.id));
            if (linked && source === this.books) await this.storage.ensureReference(book, linked);
          } catch {
            failed = true;
          }
          if (index % 20 === 0) await new Promise((resolve) => window.setTimeout(resolve, 0));
        }
      } while (!this.stopped && !this.migrating && !this.dataMigration && (this.regenerateAgain || source !== this.books));
      if (failed && !this.stopped) new import_obsidian8.Notice("Some PDF references need attention. Open the book to see the error.");
    } finally {
      this.generatingReferences = false;
    }
  }
  async localProvider(folder) {
    if (!import_obsidian8.Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
    const { LocalLibraryProvider: LocalLibraryProvider2 } = await Promise.resolve().then(() => (init_local(), local_exports));
    return new LocalLibraryProvider2(folder, this.deviceId, (canonical) => this.app.loadLocalStorage(this.localIdentitiesKey(canonical)));
  }
  localIdentitiesKey(folder) {
    return "obsidian-library-local-identities:" + folder;
  }
  localCatalogKey(folder) {
    return "obsidian-library-local-catalog:" + folder;
  }
  localCatalogSnapshot(folder) {
    const value = this.app.loadLocalStorage(this.localCatalogKey(folder));
    if (!value || typeof value !== "object") return;
    const snapshot = value;
    if (!Array.isArray(snapshot.books) || !Number.isFinite(snapshot.lastSuccessfulScan)) return;
    return {
      books: snapshot.books,
      lastSuccessfulScan: snapshot.lastSuccessfulScan,
      pausedAt: Number.isFinite(snapshot.pausedAt) ? snapshot.pausedAt : void 0
    };
  }
  pauseLocalCatalog(folder) {
    const previous = this.localCatalogSnapshot(folder);
    if (!previous || previous.pausedAt !== void 0) return;
    this.app.saveLocalStorage(this.localCatalogKey(folder), { ...previous, pausedAt: Date.now() });
  }
  async publishLocalCatalog(provider, state) {
    const now = Date.now();
    const previous = this.localCatalogSnapshot(state.folder);
    const pausedFor = pausedDuration(previous?.lastSuccessfulScan, previous?.pausedAt, now, LOCAL_SCAN_INTERVAL_MS);
    const books = reconcileMissingBooks(state.books, previous?.books ?? [], now, pausedFor);
    this.app.saveLocalStorage(this.localCatalogKey(state.folder), { books, lastSuccessfulScan: now });
    const key = this.localIdentitiesKey(state.folder);
    if (JSON.stringify(this.app.loadLocalStorage(key)) !== JSON.stringify(state.identities)) {
      this.app.saveLocalStorage(key, state.identities);
    }
    this.setBooks(books);
    await this.reconcileReferences(books, (id, url) => provider.ownsReference(state.folder, id, url));
    try {
      await this.storage.retargetLocalReferences(books, (id) => provider.previousURLs(id));
    } catch {
      this.error = "Could not update some moved PDF references. Refresh the library to retry.";
    }
    this.connected = true;
    this.lastRefresh = /* @__PURE__ */ new Date();
  }
  refreshOpenLibrary(local) {
    if (Boolean(this.localFolder) !== local) return;
    if (this.app.workspace.getLeavesOfType(VIEW).some((leaf) => leaf.view instanceof LibraryView && leaf.view.isOpen)) this.libraryViewOpened();
  }
  libraryViewOpened() {
    if (this.layoutReady) void this.run(() => this.refresh());
  }
  async reconcileReferences(books, ownsReference) {
    if (this.stopped || this.migrating || this.dataMigration) return;
    try {
      await this.storage.reconcileReferences(books, ownsReference);
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Could not clean up PDF references.";
    }
  }
  refresh() {
    if (this.stopped || this.migrating || this.dataMigration || this.changingSource || !this.localFolder && !this.origin) return Promise.resolve();
    const folder = this.localFolder;
    return this.refreshTask ?? (this.refreshTask = (folder ? this.refreshLocal(folder) : this.refreshCatalog(this.origin)).finally(async () => {
      try {
        await this.flushSnapshot();
      } finally {
        this.refreshTask = void 0;
        this.redraw();
      }
    }));
  }
  async refreshLocal(folder) {
    this.busy = true;
    this.error = "";
    this.redraw();
    try {
      const provider = await this.localProvider(folder);
      const state = await provider.readCatalog();
      if (this.stopped) return;
      await this.publishLocalCatalog(provider, state);
    } catch (error) {
      this.pauseLocalCatalog(folder);
      this.connected = false;
      this.error = error instanceof Error ? error.message : "Could not scan the PDF folder.";
    } finally {
      this.busy = false;
      this.redraw();
    }
  }
  async useLocalFolder(value) {
    if (!import_obsidian8.Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
    if (this.migrating || this.dataMigration || this.changingSource) throw new Error("Finish the current library change first.");
    this.changingSource = true;
    try {
      await this.refreshTask;
      const provider = await this.localProvider(value);
      const state = await provider.readCatalog();
      if (this.stopped) return;
      this.app.saveLocalStorage(LOCAL_FOLDER_KEY, state.folder);
      this.localFolder = state.folder;
      this.catalogIdentity = void 0;
      this.snapshotSaved = false;
      this.error = "";
      await this.publishLocalCatalog(provider, state);
    } finally {
      this.changingSource = false;
      await this.flushSnapshot();
      this.redraw();
    }
  }
  async readRemoteCatalog(origin, provider) {
    const version = await provider.checkVersion();
    return version && !this.localFolder && this.hasCatalog(origin, version) ? { version, books: this.books } : provider.readCatalog();
  }
  async publishRemoteCatalog(origin, state, provider) {
    const previousBooks = this.books;
    const previous = this.catalogIdentity;
    if (previous?.origin === origin && previous.version !== state.version) {
      const versions = this.supersededVersions.get(origin) ?? /* @__PURE__ */ new Set();
      versions.add(previous.version);
      this.supersededVersions.set(origin, versions);
    }
    this.supersededVersions.get(origin)?.delete(state.version);
    const changed = !this.hasCatalog(origin, state.version);
    if (changed) await this.restoreReplacedBooks(previousBooks, state.books);
    this.applyCatalog(origin, state);
    this.connected = true;
    this.lastRefresh = /* @__PURE__ */ new Date();
    await this.reconcileReferences(state.books, (id, url) => provider.ownsReference(id, url));
    if (changed) void this.regenerateReferences();
  }
  async restoreReplacedBooks(previousBooks, nextBooks) {
    if (!previousBooks.length || !nextBooks.length) return;
    const hidden = this.storage.deletedBookIds();
    if (!hidden.size) return;
    const nextById = new Map(nextBooks.map((book) => [book.id, book]));
    const replaced = previousBooks.flatMap((previous) => {
      const next = nextById.get(previous.id);
      if (!next || previous.source !== void 0 || !hidden.has(previous.id) || !previous.etag) return [];
      return next.source === void 0 && next.availability === "available" && (previous.availability === "missing" || next.etag && next.etag !== previous.etag) ? [previous] : [];
    });
    await Promise.all(replaced.map((book) => this.storage.restoreDeletedBook(book.id)));
  }
  async refreshCatalog(origin) {
    this.busy = true;
    this.error = "";
    this.redraw();
    try {
      const provider = new RemoteLibraryProvider(origin);
      const state = await this.readRemoteCatalog(origin, provider);
      if (this.stopped || this.origin !== origin) return;
      await this.publishRemoteCatalog(origin, state, provider);
      if (this.snapshotSaved || this.migrating || this.dataMigration) return;
      try {
        await this.storage.saveSnapshot({ schema: 1, origin, ...state });
        this.snapshotSaved = true;
      } catch {
        this.error = "Catalog refreshed. Could not save the offline snapshot.";
      }
    } catch (error) {
      if (this.stopped || this.origin !== origin) return;
      this.connected = false;
      this.error = error instanceof Error ? error.message : "Check your connection to the library server.";
    } finally {
      this.busy = false;
      this.redraw();
    }
  }
  async connect(value) {
    const origin = endpoint(value);
    if (this.migrating || this.dataMigration || this.changingSource) throw new Error("Finish the current library change first.");
    this.changingSource = true;
    try {
      await this.refreshTask;
      const provider = new RemoteLibraryProvider(origin);
      const state = await this.readRemoteCatalog(origin, provider);
      if (this.stopped) return;
      await this.saveSettings(origin);
      if (import_obsidian8.Platform.isDesktopApp) this.app.saveLocalStorage(LOCAL_FOLDER_KEY, "");
      this.localFolder = "";
      this.error = "";
      await this.publishRemoteCatalog(origin, state, provider);
      if (!this.snapshotSaved) {
        try {
          await this.storage.saveSnapshot({ schema: 1, origin, ...state });
          this.snapshotSaved = true;
        } catch {
          this.error = "Connected. Could not save the offline catalog.";
        }
      }
    } finally {
      this.changingSource = false;
      await this.flushSnapshot();
      this.redraw();
    }
  }
  redraw() {
    if (this.stopped) return;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
      const view = leaf.view;
      if (view instanceof LibraryView) void this.run(() => view.render());
    }
  }
  redrawDetails() {
    if (!this.app.workspace.getLeavesOfType(DETAILS_VIEW).length) return;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
      if (leaf.view instanceof LibraryView) leaf.view.refreshDetails();
    }
  }
  activeBook() {
    const path = this.app.workspace.getActiveFile()?.path;
    if (!path?.endsWith(".pdf")) return;
    const personals = this.storage.personals();
    return this.books.find((book) => this.storage.referencePath(book.id) === path || this.storage.folderReference(personals.get(book.id)) === path);
  }
  async saveViewerPage() {
    if (this.migrating || this.dataMigration) return;
    const path = this.app.workspace.getActiveFile()?.path;
    if (!path?.endsWith(".pdf")) return;
    const observation = this.pdfPlus.observe(path);
    if (!observation) return;
    const book = this.activeBook();
    if (!book || book.pageCount && observation.page > book.pageCount) return;
    const heads = progressHeads(this.storage.progress().get(book.id) ?? []);
    const decision = capturePage(this.pageSample, { ...observation, bookId: book.id }, heads, Date.now());
    this.pageSample = decision.sample;
    if (!decision.save || this.savingViewerPage) return;
    this.savingViewerPage = true;
    try {
      await this.record(book, observation.page, false, heads);
      decision.sample.handled = true;
    } finally {
      this.savingViewerPage = false;
    }
  }
  async libraryLeaf() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW);
    let leaf = leaves.find((candidate) => candidate.view instanceof LibraryView && candidate.view.containerEl.parentElement !== null);
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW, active: true });
      const view = leaf.view;
      if (!(view instanceof LibraryView)) throw new Error("Obsidian could not create the Library tab.");
      await view.mountLibrary();
      for (const previous of leaves) {
        if (previous !== leaf) previous.detach();
      }
    }
    return leaf;
  }
  async openLibrary() {
    const leaf = await this.libraryLeaf();
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.view instanceof LibraryView) await leaf.view.mountLibrary();
    this.libraryViewOpened();
  }
  pdfPlusStatus() {
    const app = this.app;
    const enabled = app.plugins?.enabledPlugins;
    if (!enabled || typeof enabled.has !== "function") return "unknown";
    return enabled.has("pdf-plus") ? "enabled" : "disabled";
  }
  async openBook(book, page = 1, side = false) {
    await this.openPDF(book, page, side);
  }
  async openPDF(book, page, side = false) {
    if (this.pdfPlusStatus() === "disabled") throw new Error("Enable PDF++ to open external references.");
    if (book.availability === "missing") throw new Error("Book not found on the server.");
    if (book.source === "local" && !import_obsidian8.Platform.isDesktopApp) throw new Error("Local folders are available on desktop.");
    book = this.currentAvailableBook(book);
    const linked = this.storage.folderReference(this.storage.personals().get(book.id));
    if (book.source === "local") {
      await (await this.localProvider(this.localFolder)).checkPDF(book.readUrl);
      book = this.currentAvailableBook(book);
    }
    const available = (book.source === "local" ? Promise.resolve() : new RemoteLibraryProvider(this.origin).checkPDF(book.readUrl)).catch((error) => {
      throw new Error("Could not load the PDF. " + (error instanceof Error ? error.message : "Check your connection to the library server."));
    });
    const [file] = await Promise.all([this.storage.ensureReference(book, linked), available]);
    this.currentAvailableBook(book);
    const leaf = this.app.workspace.getLeaf(side ? "split" : "tab");
    if (page > 1) {
      try {
        await leaf.openFile(file, { active: true, eState: { subpath: "#page=" + page } });
      } catch {
        await leaf.openFile(file, { active: true });
      }
      new import_obsidian8.Notice("Saved page: " + page);
    } else {
      await leaf.openFile(file, { active: true });
    }
    return leaf;
  }
  async openNote(book) {
    const note = await this.storage.note(book, this.studyRoot);
    await this.app.workspace.getLeaf("tab").openFile(note);
  }
  currentAvailableBook(book) {
    const current = this.books.find((candidate) => candidate.id === book.id && candidate.source === book.source && candidate.readUrl === book.readUrl && candidate.availability === "available");
    if (!current) throw new Error("This book is no longer available in the library.");
    return current;
  }
  async copyLink(book) {
    await this.storage.ensureReference(this.currentAvailableBook(book));
    this.currentAvailableBook(book);
    await navigator.clipboard.writeText("[[" + this.storage.referencePath(book.id) + "]]");
    new import_obsidian8.Notice("Reference copied.");
  }
  async record(book, page, completed, heads) {
    if (!Number.isSafeInteger(page) || page < 1 || book.pageCount && page > book.pageCount) {
      throw new Error("Enter a valid page number.");
    }
    await this.storage.saveProgress({
      id: crypto.randomUUID(),
      bookId: book.id,
      page,
      completed,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      deviceId: this.deviceId,
      parents: heads.map((head) => head.id)
    });
  }
  async personalize(book, values) {
    await this.storage.savePersonal(book, values);
  }
  async linkFolder(book, path) {
    await this.storage.linkFolder(book, path);
    new import_obsidian8.Notice("Folder linked to the book.");
  }
  async deleteFromLibrary(book) {
    try {
      await this.storage.deleteFromLibrary(book);
    } finally {
      this.redraw();
    }
  }
  async removeMissingBook(book) {
    if (book.availability !== "missing") throw new Error("Only missing books can be removed permanently.");
    if (this.localFolder) {
      const snapshot = this.localCatalogSnapshot(this.localFolder);
      if (snapshot) this.app.saveLocalStorage(this.localCatalogKey(this.localFolder), {
        ...snapshot,
        books: snapshot.books.filter((entry) => entry.id !== book.id)
      });
      await this.storage.deleteFromLibrary(book);
      this.setBooks(this.books.filter((entry) => entry.id !== book.id));
      this.redraw();
      return;
    }
    if (!this.origin) throw new Error("Connect to the remote library before removing this book.");
    const origin = this.origin;
    const provider = new RemoteLibraryProvider(origin);
    const state = await provider.readCatalog();
    const current = state.books.find((entry) => entry.id === book.id);
    if (!current || current.availability !== "missing") throw new Error("This book is no longer marked as missing.");
    await provider.deleteMissingBook(book.id, state.version);
    await this.storage.deleteFromLibrary(book);
    this.catalogIdentity = void 0;
    await this.refreshCatalog(origin);
  }
  async createStudyNote(book, title) {
    const ficha = await this.storage.note(book, this.studyRoot);
    return this.storage.createStudyNote(book, ficha, title, this.studyTemplate);
  }
  async openStudyNote(note, book, page = 1) {
    let pdfLeaf;
    if (!import_obsidian8.Platform.isMobile && book?.availability === "available") {
      try {
        pdfLeaf = await this.openPDF(book, page);
      } catch (error) {
        new import_obsidian8.Notice(error instanceof Error ? error.message : "Could not open the PDF alongside the note.");
      }
    }
    const noteLeaf = pdfLeaf ? this.app.workspace.createLeafBySplit(pdfLeaf, "vertical") : this.app.workspace.getLeaf("tab");
    await noteLeaf.openFile(note, { active: true });
  }
  async changeDataFolder(input, confirm) {
    if (this.migrating || this.changingSource) throw new Error("Finish the current library change first.");
    this.migrating = true;
    let committed = false;
    try {
      await this.storage.pauseWrites();
      if (!this.dataMigration) {
        await this.refreshTask;
        const migration2 = await planMigration(this.storage, this.app, input);
        if (!migration2) return true;
        if ("storage" in migration2) {
          const { root: to, legacy } = migration2.storage;
          const from = this.storage.root;
          if (!await confirm(from, to, { sourceHasData: migration2.sourceHasData })) return false;
          const latest = await planMigration(this.storage, this.app, to);
          if (!latest || !("storage" in latest) || latest.storage.legacy !== legacy || latest.sourceHasData !== migration2.sourceHasData) {
            throw new Error("Library data changed while the confirmation was open. Try again.");
          }
          await this.persistSettings(void 0, latest.storage);
          this.storage = latest.storage;
          if (!this.localFolder) {
            this.books = [];
            this.catalogIdentity = void 0;
            this.snapshotSaved = false;
          }
          committed = true;
          return true;
        }
        if (Object.values(migration2.moves).some((move) => move.phase !== "absent") && !await confirm(migration2.from, migration2.to)) return false;
        saveMigration(this.app, migration2);
        this.dataMigration = migration2;
      }
      const migration = this.dataMigration;
      const destination = await completeMigration(
        this.app,
        this.storage,
        migration,
        (value) => this.persistSettings(void 0, value)
      );
      this.storage = destination;
      this.dataMigration = void 0;
      committed = true;
      return true;
    } finally {
      this.migrating = false;
      if (!this.dataMigration) this.storage.resumeWrites();
      if (committed && this.layoutReady && !this.stopped) {
        this.redraw();
        void this.run(async () => {
          await this.loadSnapshot();
          void this.regenerateReferences();
          if (!this.books.length || !this.localFolder && !this.snapshotSaved) await this.refresh();
        });
      }
    }
  }
  saveSettings(origin) {
    if (this.dataMigration) return Promise.reject(new Error("Finish the data folder migration before saving settings."));
    return this.persistSettings(origin, this.storage);
  }
  persistSettings(origin, storage) {
    const write = this.settingsWrite.then(async () => {
      await this.saveData({
        origin: origin ?? this.origin,
        studyRoot: this.studyRoot,
        studyTemplate: this.studyTemplate,
        appearance: this.appearance,
        dataRoot: storage.root,
        legacyDataLayout: storage.legacy
      });
      if (origin !== void 0) this.origin = origin;
    });
    this.settingsWrite = write.catch(() => {
    });
    return write;
  }
};
var LibrarySettings = class extends import_obsidian8.PluginSettingTab {
  constructor(library) {
    super(library.app, library);
    this.library = library;
  }
  getSettingDefinitions() {
    return [{
      type: "group",
      heading: "Folio Shelf",
      items: [{
        name: "Library settings",
        desc: "Manage your library source, data storage, study notes and appearance.",
        aliases: [
          "Storage location",
          "PDF folder",
          "Server address",
          "Library data folder",
          "Notes folder",
          "Note template",
          "Default view",
          "Cover size",
          "Show reading progress"
        ],
        render: (setting) => {
          setting.settingEl.empty();
          renderLibrarySettings(setting.settingEl, this.library);
        }
      }]
    }];
  }
};
