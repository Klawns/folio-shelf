import { Menu, setIcon } from "obsidian";

export type FilterOption = readonly [value: string, label: string];

export function showChoiceMenu(
	button: HTMLButtonElement,
	options: FilterOption[],
	value: string,
	select: (value: string) => void,
	left = false,
): void {
	const menu = new Menu();
	for (const [key, label] of options) {
		menu.addItem(item => item.setTitle(label).setChecked(key === value).onClick(() => select(key)));
	}
	const rect = button.getBoundingClientRect();
	button.setAttribute("aria-expanded", "true");
	menu.onHide(() => {
		button.setAttribute("aria-expanded", "false");
		button.focus();
	});
	menu.showAtPosition({ x: rect.left, y: rect.bottom + 4, width: rect.width, overlap: true, left }, button.ownerDocument);
}

export function addSourceIcon(parent: HTMLElement, icon: string, cls: string): HTMLElement {
	const el = parent.createSpan({ cls, attr: { "aria-hidden": "true" } });
	setIcon(el, icon);
	return el;
}

export function settingsGroup(parent: HTMLElement, title?: string, icon?: string): HTMLElement {
	const section = parent.createEl("section", { cls: "ol-settings-section" });
	if (title && icon) {
		const heading = section.createEl("h3");
		setIcon(heading.createSpan({ attr: { "aria-hidden": "true" } }), icon);
		heading.createSpan({ text: title });
	}
	return section.createDiv("ol-settings-group");
}
