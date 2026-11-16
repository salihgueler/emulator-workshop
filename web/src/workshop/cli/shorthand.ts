// The AWS CLI shorthand syntax: Key=Value,Key2=[a,b],Key3={Inner=x}.
// Values come back as strings, lists and records; the caller types them from
// the operation's schema (see coerce.ts), as the AWS CLI does.

export type ShorthandValue = string | ShorthandValue[] | { [key: string]: ShorthandValue };
export type Shorthand = Record<string, ShorthandValue>;

export class ShorthandError extends Error {}

class Reader {
  i = 0;
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  peek(): string | undefined {
    return this.text[this.i];
  }

  done(): boolean {
    return this.i >= this.text.length;
  }

  expect(c: string): void {
    if (this.text[this.i] !== c) {
      throw new ShorthandError(`expected "${c}" at position ${this.i} in "${this.text}"`);
    }
    this.i += 1;
  }

  /** A bare value: up to a separator, honouring backslash escapes and quotes. */
  scalar(stops: string): string {
    let out = "";
    while (!this.done() && !stops.includes(this.text[this.i])) {
      const c = this.text[this.i];
      if (c === "\\" && this.i + 1 < this.text.length) {
        out += this.text[this.i + 1];
        this.i += 2;
        continue;
      }
      if (c === '"' || c === "'") {
        const end = this.text.indexOf(c, this.i + 1);
        if (end === -1) throw new ShorthandError(`unterminated quote in "${this.text}"`);
        out += this.text.slice(this.i + 1, end);
        this.i = end + 1;
        continue;
      }
      out += c;
      this.i += 1;
    }
    return out.trim();
  }

  value(stops: string): ShorthandValue {
    const c = this.peek();
    if (c === "[") {
      this.i += 1;
      const list: ShorthandValue[] = [];
      while (this.peek() !== "]") {
        if (this.done()) throw new ShorthandError(`unterminated [ in "${this.text}"`);
        list.push(this.value(",]"));
        if (this.peek() === ",") this.i += 1;
      }
      this.expect("]");
      return list;
    }
    if (c === "{") {
      this.i += 1;
      const record = this.keyvals("}");
      this.expect("}");
      return record;
    }
    return this.scalar(stops);
  }

  keyvals(end: string): Shorthand {
    const out: Shorthand = {};
    while (!this.done() && this.peek() !== end) {
      const key = this.scalar("=,}" + end);
      if (!key) throw new ShorthandError(`expected Key=Value in "${this.text}"`);
      this.expect("=");
      out[key] = this.value("," + end);
      if (this.peek() === ",") this.i += 1;
    }
    return out;
  }
}

/** Key=Value pairs, possibly nested. */
export function parseShorthand(text: string): Shorthand {
  const reader = new Reader(text.trim());
  const out = reader.keyvals("");
  if (!reader.done()) throw new ShorthandError(`unexpected "${reader.peek() ?? ""}" in "${text}"`);
  return out;
}

/** Whether a CLI value is shorthand (Key=...) rather than a plain string. */
export function looksLikeShorthand(text: string): boolean {
  return /^\s*[A-Za-z0-9_.-]+\s*=/.test(text);
}
