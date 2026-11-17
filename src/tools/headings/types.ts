export type Heading = { level: 1 | 2 | 3; text: string };

export type HeadingResult =
  | { ok: true; finalUrl: string; title: string; headings: Heading[]; droppedForInjection: number }
  | { ok: false; reason: string };

/** Reads only the H1 to H3 headings and the title of a public page. Never throws; a failure is a result. */
export interface HeadingReader {
  read(url: string): Promise<HeadingResult>;
}
