import { Progress, hasConflict } from "./model";

export interface PageSample {
	viewer: object;
	document: object;
	bookId: string;
	page: number;
	since: number;
	handled: boolean;
	moved: boolean;
}

export interface PageObservation {
	viewer: object;
	document: object;
	bookId: string;
	page: number;
}

export interface CaptureDecision {
	sample: PageSample;
	save: boolean;
}

const SETTLE_TIME = 2000;

/** Applies the automatic-capture policy without depending on Obsidian or PDF++. */
export function capturePage(previous: PageSample | undefined, observation: PageObservation,
	heads: Progress[], now: number): CaptureDecision {
	const sameDocument = previous?.viewer === observation.viewer
		&& previous.document === observation.document && previous.bookId === observation.bookId;
	if (!sameDocument || previous.page !== observation.page) {
		return {
			sample: {
				...observation, since: now, handled: false, moved: sameDocument,
			},
			save: false,
		};
	}

	if (previous.handled || now - previous.since < SETTLE_TIME) return { sample: previous, save: false };
	const current = heads[0];
	const blocked = hasConflict(heads) || current?.completed || observation.page === (current?.page ?? 1)
		|| (!previous.moved && observation.page < (current?.page ?? 1));
	if (blocked) return { sample: { ...previous, handled: true }, save: false };
	return { sample: previous, save: true };
}
