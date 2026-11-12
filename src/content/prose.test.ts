/**
 * prose.test.ts — 本文の和文に空白が紛れ込んでいないことの検査
 * (docs/specs/90_remaining_work.md C-6)
 */

import { describe, expect, it } from "vitest";
import { findStraySpaces, isAllowedSpace, type StraySpace } from "./prose";
import { getTopic } from "./topics";

/**
 * 意図して空けてある箇所。空白を含む語句をそのまま書く(前後の文字で照合する)。
 * 本文に同じ形の箇所を足したときは、ここにも足す。
 */
const ALLOWED = [
  // 参考文献の「人名 著, 人名 訳『書名』」
  "キッテル 著, 宇野良清ほか 訳",
  "アシュクロフト・マーミン 著, 松原武生ほか 訳",
  "カリティ 著, 松村源太郎 訳",
  // 人名(姓 名)と書名
  "坂 公恭",
  "改訂 金属物理学序論",
  // 図のボタン名の引用(kirkendall-effect/darken.ts のラベルと同じ表記)
  "56 日間 焼鈍して測る",
  // 節名の参照の区切り(cottrell-atmosphere の「§雰囲気が生まれる」)
  "雰囲気が生まれる で予告した",
];

const refTitle = (slug: string): string | undefined => getTopic(slug)?.title;

function kinds(source: string): Array<StraySpace["kind"]> {
  return findStraySpaces(source, refTitle).map((h) => h.kind);
}

describe("findStraySpaces", () => {
  it("和文の途中の改行と、行の中の空白を見つける", () => {
    const hits = findStraySpaces(
      "<p>\n  金属の銅は電気を\n  通します。状態を 指定します。\n</p>",
    );
    expect(
      hits.map((h) => [
        h.line,
        h.kind,
        h.before.slice(-3),
        h.after.slice(0, 3),
      ]),
    ).toEqual([
      [2, "和文と和文の間", "電気を", "通しま"],
      [3, "和文と和文の間", "状態を", "指定し"],
    ]);
  });

  it("句読点・かぎ括弧の前後の空白を見つける", () => {
    expect(kinds("<p>です。\n  次に進みます。</p>")).toEqual(["約物の前後"]);
    expect(kinds("<p>です。 1 次元では</p>")).toEqual(["約物の前後"]);
    expect(kinds("<p>これは 「泉」 です</p>")).toEqual([
      "約物の前後",
      "約物の前後",
    ]);
    expect(kinds("<p>組織・\n  転位の張り出し</p>")).toEqual(["約物の前後"]);
    expect(kinds("<p>半径（ r ）です</p>")).toEqual([
      "約物の前後",
      "約物の前後",
    ]);
  });

  it("英数字・数式と和文の間の空白は対象にしない", () => {
    expect(kinds("<p>図1 の 2 倍、850 ℃ まで。C 曲線</p>")).toEqual([]);
    expect(kinds('<p>波数 <M tex="k" /> で指定します</p>')).toEqual([]);
    expect(kinds("<p>反射 (200) と (222) が欠ける</p>")).toEqual([]);
    expect(kinds("<p>上: 玉は跳ね返る</p>")).toEqual([]);
  });

  it("前後に空白を置く記号(— や →)は、約物と隣り合っても対象にしない", () => {
    expect(kinds("<p>まさに — 「泉」 — です</p>")).toEqual([]);
    expect(kinds("<p>600 ℃ → 「500 ℃」</p>")).toEqual([]);
  });

  it("インライン要素の境界をまたぐ空白を見つける", () => {
    expect(
      kinds("<p>どちらも\n  <strong>原子が</strong>\n  並びます</p>"),
    ).toEqual(["和文と和文の間", "和文と和文の間"]);
    expect(
      kinds('<p>これは、\n  <a href="/x/">逆格子空間</a>の記事</p>'),
    ).toEqual(["約物の前後"]);
    expect(
      kinds("<p>どちらも<strong\n  >原子が</strong\n  >並びます</p>"),
    ).toEqual([]);
  });

  it("数式の前後でも、約物との間の空白は見つける", () => {
    expect(kinds('<p>2 倍、\n  <M tex="E" /> は 4 倍</p>')).toEqual([
      "約物の前後",
    ]);
    expect(kinds('<p>これを <M tex="E" /> 、と書く</p>')).toEqual([
      "約物の前後",
    ]);
    expect(
      kinds("<p>式 <M tex={String.raw`\\frac{a}{b}`} /> は比です</p>"),
    ).toEqual([]);
  });

  it("別行立ての数式とブロック要素は流れを区切る", () => {
    expect(
      kinds(
        '<p>次の式になります</p>\n<M block tex="E = mc^2" />\n<p>ここで</p>',
      ),
    ).toEqual([]);
    expect(kinds("<ul>\n  <li>鉄</li>\n  <li>銅</li>\n</ul>")).toEqual([]);
    expect(kinds("<p>\n  文章です。\n</p>")).toEqual([]);
    expect(kinds("<p>一行目<br />\n  二行目</p>")).toEqual([]);
  });

  it("<ArticleRef /> は記事名に置き換えて前後の文字を見る", () => {
    expect(
      kinds(
        '<p>詳しくは\n  <ArticleRef slug="reciprocal-lattice" />の記事で</p>',
      ),
    ).toEqual(["和文と和文の間"]);
    // 記事名が英字で始まるときは、英数字と和文の間の空白になる
    expect(
      kinds('<p>詳しくは\n  <ArticleRef slug="pn-junction" />の記事で</p>'),
    ).toEqual([]);
    expect(
      kinds(
        '<p>詳しくは<ArticleRef slug="reciprocal-lattice" />\n  の記事で</p>',
      ),
    ).toEqual(["和文と和文の間"]);
    expect(
      kinds(
        '<p><ArticleRef slug="gp-zones">GP ゾーン</ArticleRef\n  >の記事で</p>',
      ),
    ).toEqual([]);
  });

  it("フロントマター・属性値・{式}・style の中は検査しない", () => {
    const source = [
      "---",
      'const note = "あ い";',
      "---",
      '<Figure caption="図1. あ い。 う" alt="あ い" />',
      '<p>{"あ い"}</p>',
      "<style>\n  /* あ い */\n</style>",
    ].join("\n");
    expect(kinds(source)).toEqual([]);
  });
});

describe("isAllowedSpace", () => {
  it("語句の中の空白に当たる箇所だけを許す", () => {
    const hits = findStraySpaces(
      "<li>キッテル 著, 宇野良清ほか 訳『固体物理学入門』は 定番です</li>",
    );
    expect(hits.map((h) => isAllowedSpace(h, ALLOWED))).toEqual([
      true,
      true,
      false,
    ]);
  });
});

describe("全ページの本文", () => {
  const pages = import.meta.glob<string>("../pages/**/*.astro", {
    query: "?raw",
    import: "default",
    eager: true,
  });

  it("検査するページが読めている", () => {
    expect(Object.keys(pages).length).toBeGreaterThanOrEqual(18);
  });

  for (const [path, source] of Object.entries(pages)) {
    it(`${path.replace("../pages/", "")} に和文の途中の空白がない`, () => {
      const hits = findStraySpaces(source, refTitle)
        .filter((h) => !isAllowedSpace(h, ALLOWED))
        .map(
          (h) =>
            `L${h.line} ${h.kind}: …${h.before.slice(-12)}▮${h.after.slice(0, 12)}…`,
        );
      // 落ちたら: 空白(改行)を取り除く。意図した空白なら ALLOWED に足す
      expect(hits).toEqual([]);
    });
  }
});
