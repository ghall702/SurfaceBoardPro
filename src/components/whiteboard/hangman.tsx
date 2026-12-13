// Hangman for whiteboard split view. Pro holds the answer; only the masked pattern is shared.
export type HmPublic = { pattern: string; wrong: string[]; guessed: string[]; misses: number; deaths: number; done: boolean };
export const HM_PARTS = 10; // gallows parts per person
const KB_ROWS = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];

export const mask = (word: string, guessed: string[], reveal = false) =>
  word.split("").map(ch => (/[A-Z]/.test(ch) ? (reveal || guessed.includes(ch) ? ch : "_") : ch)).join("");

export function newGame(word: string): HmPublic {
  return { pattern: mask(word, []), wrong: [], guessed: [], misses: 0, deaths: 0, done: false };
}

/** Apply a letter. When a person is fully drawn, a fresh person starts — the game never ends on a death. */
export function guess(word: string, s: HmPublic, letter: string): HmPublic {
  const L = letter.toUpperCase();
  if (s.done || !/^[A-Z]$/.test(L) || s.guessed.includes(L) || s.wrong.includes(L)) return s;
  if (word.includes(L)) {
    const guessed = [...s.guessed, L];
    const pattern = mask(word, guessed);
    return { ...s, guessed, pattern, done: !pattern.includes("_") };
  }
  let misses = s.misses + 1, deaths = s.deaths;
  if (misses >= HM_PARTS) { deaths += 1; misses = 0; }
  return { ...s, wrong: [...s.wrong, L], misses, deaths };
}

function Person({ parts, small }: { parts: number; small?: boolean }) {
  const s = "#0f172a";
  const show = (n: number) => parts >= n;
  return (
    <svg viewBox="0 0 120 140" className={small ? "h-14 w-12" : "h-full max-h-56 w-auto"} aria-hidden="true">
      {show(1) && <line x1="10" y1="132" x2="70" y2="132" stroke={s} strokeWidth="4" strokeLinecap="round" />}
      {show(2) && <line x1="25" y1="132" x2="25" y2="10" stroke={s} strokeWidth="4" strokeLinecap="round" />}
      {show(3) && <line x1="25" y1="10" x2="85" y2="10" stroke={s} strokeWidth="4" strokeLinecap="round" />}
      {show(4) && <line x1="85" y1="10" x2="85" y2="28" stroke={s} strokeWidth="3" strokeLinecap="round" />}
      {show(5) && <circle cx="85" cy="40" r="12" stroke={s} strokeWidth="3" fill="none" />}
      {show(6) && <line x1="85" y1="52" x2="85" y2="90" stroke={s} strokeWidth="3" strokeLinecap="round" />}
      {show(7) && <line x1="85" y1="62" x2="70" y2="78" stroke={s} strokeWidth="3" strokeLinecap="round" />}
      {show(8) && <line x1="85" y1="62" x2="100" y2="78" stroke={s} strokeWidth="3" strokeLinecap="round" />}
      {show(9) && <line x1="85" y1="90" x2="72" y2="112" stroke={s} strokeWidth="3" strokeLinecap="round" />}
      {show(10) && <line x1="85" y1="90" x2="98" y2="112" stroke={s} strokeWidth="3" strokeLinecap="round" />}
    </svg>
  );
}

export function HangmanView({ state, onGuess, canGuess, answer }: { state: HmPublic | null; onGuess?: (l: string) => void; canGuess: boolean; answer?: string }) {
  if (!state) return <p className="text-sm text-muted-foreground">Waiting for a word…</p>;
  return (
    <div className="flex w-full max-w-xl flex-col items-center gap-4 rounded-2xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.12)]">
      <div className="flex h-56 items-end gap-3">
        {state.deaths > 0 && (
          <div className="flex flex-wrap items-end gap-1 opacity-40" title={`${state.deaths} out`}>
            {Array.from({ length: state.deaths }, (_, i) => <Person key={i} parts={HM_PARTS} small />)}
          </div>
        )}
        <Person parts={state.misses} />
      </div>
      {state.deaths > 0 && <p className="text-xs font-semibold text-muted-foreground">Person {state.deaths + 1}</p>}
      <p className="text-center font-mono text-3xl font-bold tracking-[0.35em] text-foreground">{state.pattern}</p>
      {answer && !state.done && <p className="text-xs text-muted-foreground">Answer (only you see this): <b>{answer}</b></p>}
      {state.done && <p className="rounded-full bg-emerald-100 px-4 py-1.5 text-sm font-semibold text-emerald-800">Well done!</p>}
      <div className="flex flex-col items-center gap-1.5">
        {KB_ROWS.map(row => (
          <div key={row} className="flex justify-center gap-1.5">
            {row.split("").map(l => {
              const used = state.guessed.includes(l) || state.wrong.includes(l);
              const wrong = state.wrong.includes(l);
              return (
                <button key={l} disabled={!canGuess || used || state.done} onClick={() => onGuess?.(l)}
                  className={`h-10 w-10 rounded-lg text-sm font-bold transition ${used ? (wrong ? "bg-red-100 text-red-400" : "bg-emerald-100 text-emerald-700") : "bg-muted text-foreground hover:bg-primary hover:text-primary-foreground"} disabled:cursor-default`}>
                  {l}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
