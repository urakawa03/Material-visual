/**
 * prose.ts — 本文の和文に紛れ込んだ空白の検査(docs/specs/90_remaining_work.md C-6)
 *
 * .astro の本文を行の途中で折り返すと、和文と和文の間の改行が Chrome では
 * 空白として表示される(Firefox は詰めて表示する)。prettier は既存の空白を
 * 残したまま行を組み直すので、一度入ると見た目では気づきにくい。
 * prose.test.ts が全ページをこの関数に通し、該当があればテストを落とす。
 *
 * 検査するのは、表示上の空白のうち次の 2 種類だけ(英数字・数式と和文の間の
 * 空白はサイトの書き方なので対象外):
 *  - 和文と和文の間の空白
 *  - 全角の約物(、。「」・ など)の前後の空白
 */

export interface StraySpace {
  /** ソース上の行番号(1 始まり) */
  line: number;
  kind: "和文と和文の間" | "約物の前後";
  /** 空白の直前までの文字列(空白は 1 つにまとめてある) */
  before: string;
  /** 空白の直後からの文字列 */
  after: string;
}

/** 文字の流れを区切らない要素(境界の前後の空白が 1 つにつながる)。"" は <> */
const INLINE_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "cite",
  "code",
  "data",
  "dfn",
  "em",
  "i",
  "kbd",
  "mark",
  "q",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
  "",
]);
/** 中身を本文として読まない要素 */
const RAW_TAGS = new Set(["script", "style", "svg", "pre", "textarea"]);

/**
 * 全角の約物(前後に空白を置かない)。半角の括弧 ( ) やコロン : は本文で
 * 英数字と同じように使うので含めない — 取り違えないよう全角の記号は \u で書く
 */
const PUNCT = new Set(
  "、。・「」『』【】〈〉《》〔〕〜" +
    "\uFF0C\uFF0E" + // 全角のコンマ・ピリオド
    "\uFF1A\uFF1B\uFF01\uFF1F" + // 全角のコロン・セミコロン・感嘆符・疑問符
    "\uFF08\uFF09\uFF3B\uFF3D\uFF5E", // 全角の丸括弧・角括弧・チルダ
);
/** 前後に空白を置いて書く記号。約物と隣り合っても空白は残す */
const SPACED = new Set("—–―→←↔⇒");

/** 数式(<M />)の代わりに置く文字。和文でも約物でもない 1 文字として扱う */
const MATH = "";
/** 中身のわからないもの({式}・画像など)の代わりに置く文字。隣の空白は検査しない */
const OPAQUE = "";

const CONTEXT_CHARS = 40;

function isJapanese(ch: string): boolean {
  if (PUNCT.has(ch)) return false;
  const c = ch.codePointAt(0) ?? 0;
  return (
    (c >= 0x3040 && c <= 0x30ff) || // ひらがな・カタカナ(ー を含む)
    (c >= 0x3400 && c <= 0x9fff) || // 漢字
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xff10 && c <= 0xff5a) || // 全角英数
    (c >= 0xff66 && c <= 0xff9f) || // 半角カタカナ
    ch === "々" ||
    ch === "〆"
  );
}

function isSpace(ch: string): boolean {
  return ch === " " || ch === "\n" || ch === "\t" || ch === "\r";
}

/* ---------------------------------------------------------------- 字句解析 */

function skipString(s: string, start: number, quote: string): number {
  let k = start + 1;
  while (k < s.length) {
    const c = s.charAt(k);
    if (c === "\\") k += 2;
    else if (c === quote) return k + 1;
    else k++;
  }
  return s.length;
}

function skipTemplate(s: string, start: number): number {
  let k = start + 1;
  while (k < s.length) {
    const c = s.charAt(k);
    if (c === "\\") k += 2;
    else if (c === "`") return k + 1;
    else if (c === "$" && s.charAt(k + 1) === "{") k = braceEnd(s, k + 1);
    else k++;
  }
  return s.length;
}

/** s[start] が "{" のとき、対応する "}" の次の位置(文字列の中の括弧は数えない) */
function braceEnd(s: string, start: number): number {
  let depth = 0;
  let j = start;
  while (j < s.length) {
    const c = s.charAt(j);
    if (c === '"' || c === "'") {
      j = skipString(s, j, c);
      continue;
    }
    if (c === "`") {
      j = skipTemplate(s, j);
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return j + 1;
    j++;
  }
  return s.length;
}

/** s[start] が "<" のとき、タグを閉じる ">" の次の位置(属性値の中は読み飛ばす) */
function tagEnd(s: string, start: number): number {
  let j = start + 1;
  while (j < s.length) {
    const c = s.charAt(j);
    if (c === '"' || c === "'") {
      const k = s.indexOf(c, j + 1);
      j = k < 0 ? s.length : k + 1;
    } else if (c === "{") {
      j = braceEnd(s, j);
    } else if (c === ">") {
      return j + 1;
    } else {
      j++;
    }
  }
  return s.length;
}

function isTagStart(s: string, i: number): boolean {
  return s.charAt(i) === "<" && /[A-Za-z/!>]/.test(s.charAt(i + 1));
}

/* ---------------------------------------------------------------- 流れの解析 */

interface Unit {
  ch: string;
  /** ソース上の位置(行番号の計算用) */
  at: number;
}

function scanRun(
  run: readonly Unit[],
  source: string,
  out: StraySpace[],
): void {
  const text = (from: number, to: number): string =>
    run
      .slice(Math.max(0, from), to)
      .map((u) => (u.ch === MATH ? "§" : u.ch === OPAQUE ? "…" : u.ch))
      .join("")
      .replace(/\s+/g, " ");

  let i = 0;
  while (i < run.length) {
    if (!isSpace(run[i].ch)) {
      i++;
      continue;
    }
    let j = i;
    while (j < run.length && isSpace(run[j].ch)) j++;
    // ブロックの先頭・末尾の空白は表示されない
    if (i > 0 && j < run.length) {
      const a = run[i - 1].ch;
      const b = run[j].ch;
      let kind: StraySpace["kind"] | null = null;
      if (PUNCT.has(a) || PUNCT.has(b)) {
        const other = PUNCT.has(a) ? (PUNCT.has(b) ? "" : b) : a;
        if (!SPACED.has(other) && other !== OPAQUE) kind = "約物の前後";
      } else if (isJapanese(a) && isJapanese(b)) {
        kind = "和文と和文の間";
      }
      if (kind) {
        out.push({
          line: source.slice(0, run[i].at).split("\n").length,
          kind,
          before: text(i - CONTEXT_CHARS, i),
          after: text(j, j + CONTEXT_CHARS),
        });
      }
    }
    i = j;
  }
}

/**
 * .astro のソースから、本文の和文に紛れ込んだ空白を探す。
 *
 * インライン要素(strong・a など)の境界は透過として扱い、<M /> は数式 1 文字、
 * <ArticleRef slug="…" /> は refTitle が返す記事名に置き換えて前後の文字を見る。
 * フロントマター・属性値・{式}・script / style / svg の中は検査しない。
 */
export function findStraySpaces(
  source: string,
  refTitle: (slug: string) => string | undefined = () => undefined,
): StraySpace[] {
  const out: StraySpace[] = [];
  const fm = /^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/.exec(source);
  let i = fm ? fm[0].length : 0;
  const n = source.length;

  let run: Unit[] = [];
  const flush = (): void => {
    if (run.length > 0) scanRun(run, source, out);
    run = [];
  };

  while (i < n) {
    if (source.startsWith("<!--", i)) {
      const j = source.indexOf("-->", i + 4);
      i = j < 0 ? n : j + 3; // コメントは透過
      continue;
    }
    if (isTagStart(source, i)) {
      const end = tagEnd(source, i);
      const raw = source.slice(i, end);
      const m = /^<\s*(\/?)\s*([A-Za-z][A-Za-z0-9.:_-]*)?/.exec(raw);
      const closing = m?.[1] === "/";
      const name = m?.[2] ?? "";
      const selfClosing = raw.trimEnd().endsWith("/>");
      const at = i;
      i = end;
      if (name === "M") {
        // <M block … /> は別行立ての数式なので流れを区切る
        if (/^<M\s+block\b/.test(raw)) flush();
        else run.push({ ch: MATH, at });
      } else if (name === "ArticleRef") {
        // 中身のない形は記事名が入る。中身のある形の開き・閉じタグは透過
        if (selfClosing) {
          const slug = /slug="([^"]+)"/.exec(raw)?.[1];
          const title = (slug && refTitle(slug)) || OPAQUE;
          for (const ch of title) run.push({ ch, at });
        }
      } else if (name === "img" || name === "input" || name === "wbr") {
        run.push({ ch: OPAQUE, at });
      } else if (!INLINE_TAGS.has(name)) {
        flush();
        if (!closing && !selfClosing && RAW_TAGS.has(name.toLowerCase())) {
          const close = new RegExp(`</\\s*${name}\\s*>`, "i").exec(
            source.slice(i),
          );
          i = close ? i + close.index : n;
        }
      }
      continue;
    }
    const c = source.charAt(i);
    if (c === "{") {
      run.push({ ch: OPAQUE, at: i });
      i = braceEnd(source, i);
      continue;
    }
    if (c === "&") {
      // 実体参照(&nbsp; など)は意図して書いた 1 文字として扱う
      const ent = /^&[#A-Za-z0-9]+;/.exec(source.slice(i, i + 12));
      if (ent) {
        run.push({ ch: OPAQUE, at: i });
        i += ent[0].length;
        continue;
      }
    }
    // サロゲートペアも 1 文字として読む
    const ch = String.fromCodePoint(source.codePointAt(i) ?? 0);
    run.push({ ch, at: i });
    i += ch.length;
  }
  flush();
  return out;
}

/**
 * 意図して空けてある箇所(参考文献の「人名 著, 人名 訳」など)かどうか。
 * phrase は空白を含む語句で、その空白のどれかが hit の位置に当たれば真。
 */
export function isAllowedSpace(
  hit: StraySpace,
  phrases: readonly string[],
): boolean {
  for (const phrase of phrases) {
    for (let k = phrase.indexOf(" "); k >= 0; k = phrase.indexOf(" ", k + 1)) {
      if (
        hit.before.endsWith(phrase.slice(0, k)) &&
        hit.after.startsWith(phrase.slice(k + 1))
      ) {
        return true;
      }
    }
  }
  return false;
}
