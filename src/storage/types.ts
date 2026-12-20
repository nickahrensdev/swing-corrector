/** A video handed to storage: a file URI on native, a Blob on web. */
export type VideoInput = { uri?: string; blob?: Blob; mime?: string };

/** A playable video. On web `blob` is set too, for the analyzer. */
export type VideoSource = { uri: string; mime: string; blob?: Blob };
