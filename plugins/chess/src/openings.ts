/** Openings by the names people use, so that a lesson on one is written from its position. Only well-known first moves. */
const OPENINGS: readonly (readonly [name: string, called: RegExp, moves: string])[] = [
  ["Ruy Lopez", /\bruy l[oó]pez|\bspanish (?:game|opening)/i, "e4 e5 Nf3 Nc6 Bb5"],
  ["Berlin Defence", /\bberlin (?:defen[cs]e|wall)/i, "e4 e5 Nf3 Nc6 Bb5 Nf6"],
  ["Italian Game", /\bitalian (?:game|opening)/i, "e4 e5 Nf3 Nc6 Bc4"],
  ["Giuoco Piano", /\bgiuoco piano/i, "e4 e5 Nf3 Nc6 Bc4 Bc5"],
  ["Two Knights Defence", /\btwo knights defen[cs]e/i, "e4 e5 Nf3 Nc6 Bc4 Nf6"],
  ["Scotch Game", /\bscotch (?:game|opening)/i, "e4 e5 Nf3 Nc6 d4"],
  ["Four Knights Game", /(?<!scotch )\bfour knights game/i, "e4 e5 Nf3 Nc6 Nc3 Nf6"],
  ["Petrov Defence", /\bpetrov|\bpetroff|\brussian (?:game|defen[cs]e)/i, "e4 e5 Nf3 Nf6"],
  ["Philidor Defence", /\bphilidor(?:['’]s)? defen[cs]e/i, "e4 e5 Nf3 d6"],
  ["Vienna Game", /\bvienna (?:game|opening)/i, "e4 e5 Nc3"],
  ["King's Gambit", /\bking['’]?s gambit/i, "e4 e5 f4"],
  ["Sicilian Defence", /(?<!reversed )\bsicilian/i, "e4 c5"],
  ["Najdorf Sicilian", /\bnajdorf/i, "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6"],
  ["Sicilian Dragon", /\bsicilian dragon|(?<!accelerated )\bdragon (?:variation|sicilian)/i, "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6"],
  ["French Defence", /\bfrench defen[cs]e/i, "e4 e6"],
  ["Caro-Kann Defence", /\bcaro[- ]kann/i, "e4 c6"],
  ["Scandinavian Defence", /\bscandinavian/i, "e4 d5"],
  ["Pirc Defence", /\bpirc/i, "e4 d6 d4 Nf6"],
  ["Alekhine's Defence", /\balekhine(?:['’]s)? defen[cs]e/i, "e4 Nf6"],
  ["Queen's Gambit", /\bqueen['’]?s gambit/i, "d4 d5 c4"],
  ["Queen's Gambit Declined", /\bqueen['’]?s gambit declined/i, "d4 d5 c4 e6"],
  ["Queen's Gambit Accepted", /\bqueen['’]?s gambit accepted/i, "d4 d5 c4 dxc4"],
  ["Slav Defence", /(?<!semi[- ])\bslav defen[cs]e/i, "d4 d5 c4 c6"],
  ["London System", /\blondon system/i, "d4 d5 Bf4"],
  ["Catalan Opening", /\bcatalan/i, "d4 Nf6 c4 e6 g3"],
  ["Nimzo-Indian Defence", /\bnimzo[- ]indian/i, "d4 Nf6 c4 e6 Nc3 Bb4"],
  ["Queen's Indian Defence", /\bqueen['’]?s indian/i, "d4 Nf6 c4 e6 Nf3 b6"],
  ["King's Indian Defence", /\bking['’]?s indian defen[cs]e/i, "d4 Nf6 c4 g6 Nc3 Bg7"],
  ["Grünfeld Defence", /\bgr(?:ü|u|ue)nfeld/i, "d4 Nf6 c4 g6 Nc3 d5"],
  ["Dutch Defence", /\bdutch defen[cs]e/i, "d4 f5"],
];

/** What a request is about, as the app writes it: an opening in passing (another lesson, the learner's rival) is not the subject. */
const SUBJECT = /^(?:Concept|This lesson): *(.+)$/m;
const ANOTHER_MATTER = /\b(?:not|end(?:ing|game)s?|puzzles?|accelerated|hyperaccelerated)\b/i;

/** The one opening a request is about; when it names several, the longest if the others lead to it, and otherwise none. */
export function openingIn(request: string): { name: string; moves: string[] } | undefined {
  const text = SUBJECT.exec(request)?.[1] ?? "";
  if (ANOTHER_MATTER.test(text)) return undefined;
  const named = OPENINGS.filter(([, called]) => called.test(text)).sort((a, b) => b[2].length - a[2].length);
  const [longest] = named;
  if (!longest || named.some(([, , moves]) => longest[2] !== moves && !longest[2].startsWith(`${moves} `))) return undefined;
  return { name: longest[0], moves: longest[2].split(" ") };
}

export const LINES = OPENINGS.map(([name, , moves]) => ({ name, moves: moves.split(" ") }));
