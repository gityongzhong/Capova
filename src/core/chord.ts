// 和弦语义层：把 "Cmaj7/G" 拆成 根音 + 品质 + 低音，转调时只动音高不动品质。

export const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

const BASE_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const FLAT_MAJOR = new Set(["F", "Bb", "Eb", "Ab", "Db", "Gb", "Cb"]);
const FLAT_MINOR = new Set(["D", "G", "C", "F", "Bb", "Eb", "Ab"]);

export interface Chord {
  root: number;
  quality: string;
  bass: number | null;
}

function noteToPc(note: string): number | null {
  const base = BASE_PC[note[0]?.toUpperCase() ?? ""];
  if (base === undefined) return null;
  let pc = base;
  for (const ch of note.slice(1)) {
    if (ch === "#") pc += 1;
    else if (ch === "b") pc -= 1;
  }
  return ((pc % 12) + 12) % 12;
}

export function parseChordName(raw: string): Chord | null {
  const m = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(raw.trim());
  if (!m) return null;
  const root = noteToPc(m[1]);
  if (root === null) return null;
  const bass = m[3] ? noteToPc(m[3]) : null;
  return { root, quality: m[2] ?? "", bass };
}

export function chordToString(c: Chord, useFlats: boolean): string {
  const names = useFlats ? FLATS : SHARPS;
  const head = names[c.root] + c.quality;
  return c.bass === null ? head : `${head}/${names[c.bass]}`;
}

export function transposeChordName(raw: string, semitones: number, useFlats: boolean): string {
  if (!semitones) {
    const c = parseChordName(raw);
    return c ? chordToString(c, useFlats) : raw;
  }
  const c = parseChordName(raw);
  if (!c) return raw;
  const root = (((c.root + semitones) % 12) + 12) % 12;
  const bass = c.bass === null ? null : (((c.bass + semitones) % 12) + 12) % 12;
  return chordToString({ root, quality: c.quality, bass }, useFlats);
}

const DEGREE = ["1", "b2", "2", "b3", "3", "4", "#4", "5", "b6", "6", "b7", "7"];

export function chordToDegree(raw: string, keyPc: number): string {
  const c = parseChordName(raw);
  if (!c) return raw;
  const rel = ((c.root - keyPc) % 12 + 12) % 12;
  const bass = c.bass === null ? "" : "/" + DEGREE[((c.bass - keyPc) % 12 + 12) % 12];
  return DEGREE[rel] + c.quality + bass;
}

export function keyRootPc(key: string | undefined): number | null {
  if (!key) return null;
  return noteToPc(key.trim().replace(/m$/, ""));
}

export function keyPrefersFlats(key: string | undefined): boolean {
  if (!key) return false;
  const k = key.trim();
  if (k.includes("b")) return true;
  if (k.includes("#")) return false;
  const minor = /m$/.test(k);
  const root = k.replace(/m$/, "");
  return minor ? FLAT_MINOR.has(root) : FLAT_MAJOR.has(root);
}

export function transposeKeyName(key: string | undefined, semitones: number, useFlats: boolean): string | undefined {
  if (!key) return undefined;
  const minor = /m$/.test(key.trim());
  const root = key.trim().replace(/m$/, "");
  const pc = noteToPc(root);
  if (pc === null) return key;
  const next = ((((pc + semitones) % 12) + 12) % 12);
  const names = useFlats ? FLATS : SHARPS;
  return names[next] + (minor ? "m" : "");
}
