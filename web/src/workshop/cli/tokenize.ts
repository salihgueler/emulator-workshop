// Splits a shell command line into words the way a POSIX shell would for the
// commands the lab uses: single quotes (literal), double quotes (with \" \\ \$
// escapes), backslash-newline continuations and # comments. No variables,
// globbing, pipes or subshells: the terminal runs one command per line.

export class TokenizeError extends Error {}

export function tokenize(line: string): string[] {
  const words: string[] = [];
  let word = "";
  let inWord = false;
  let i = 0;
  const flush = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  while (i < line.length) {
    const c = line[i];
    if (c === "\\") {
      const next = line[i + 1];
      if (next === "\n") {
        i += 2; // line continuation
        continue;
      }
      if (next === "\r" && line[i + 2] === "\n") {
        i += 3;
        continue;
      }
      if (next !== undefined) {
        word += next;
        inWord = true;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end === -1) throw new TokenizeError("unterminated single quote");
      word += line.slice(i + 1, end);
      inWord = true;
      i = end + 1;
      continue;
    }
    if (c === '"') {
      i += 1;
      inWord = true;
      let closed = false;
      while (i < line.length) {
        const d = line[i];
        // Inside double quotes a backslash-newline is a line continuation, as in bash.
        if (d === "\\" && line[i + 1] === "\n") {
          i += 2;
          continue;
        }
        if (d === "\\" && (line[i + 1] === '"' || line[i + 1] === "\\" || line[i + 1] === "$")) {
          word += line[i + 1];
          i += 2;
          continue;
        }
        if (d === '"') {
          closed = true;
          i += 1;
          break;
        }
        word += d;
        i += 1;
      }
      if (!closed) throw new TokenizeError("unterminated double quote");
      continue;
    }
    if (c === "#" && !inWord) {
      const nl = line.indexOf("\n", i);
      i = nl === -1 ? line.length : nl;
      continue;
    }
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      flush();
      i += 1;
      continue;
    }
    word += c;
    inWord = true;
    i += 1;
  }
  flush();
  return words;
}

/** Splits a pasted block into separate commands: one per line, joining continuations and quotes. */
export function splitCommands(text: string): string[] {
  const commands: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\" && quote === '"' && i + 1 < text.length) {
        current += c + text[i + 1];
        i += 1;
        continue;
      }
      if (c === quote) quote = null;
      current += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      current += c;
      continue;
    }
    if (c === "\\" && text[i + 1] === "\n") {
      current += "\\\n";
      i += 1;
      continue;
    }
    if (c === "\n") {
      if (current.trim()) commands.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  if (current.trim()) commands.push(current);
  return commands;
}

/** Whether a typed command is unfinished: it ends with a line continuation or leaves a quote open. */
export function needsMoreInput(text: string): boolean {
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\" && quote === '"') {
        i += 1;
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (c === "\\") i += 1;
  }
  return quote !== null || /\\$/.test(text);
}
