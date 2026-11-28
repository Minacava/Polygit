import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getParser, inferFormat, markdownParser } from "../../dist/parsers/index.js";

describe("markdown parser", () => {
  it("infers markdown format from extension", () => {
    assert.equal(inferFormat("sources/readme.md"), "markdown");
    assert.equal(inferFormat("sources/app.json"), "json-i18n");
    assert.equal(inferFormat("sources/notes.txt"), null);
  });

  it("segments headings and prose, keeps fences raw", () => {
    const input = [
      "# Title",
      "",
      "Hello world. Second sentence.",
      "",
      "```js",
      "const x = 1;",
      "```",
      "",
      "Footer text.",
      "",
    ].join("\n");

    const parsed = markdownParser.parse(input);
    assert.equal(parsed.format, "markdown");
    assert.ok(parsed.segments.length >= 3);
    assert.ok(parsed.segments.some((s) => s.sourceText.includes("Title")));
    assert.ok(!parsed.segments.some((s) => s.sourceText.includes("const x")));
  });

  it("keeps YAML front matter raw (including slug)", () => {
    const input = ["---", "slug: my-post", "title: Hello", "---", "", "Body text.", ""].join("\n");
    const parsed = markdownParser.parse(input);
    assert.ok(!parsed.segments.some((s) => s.sourceText.includes("slug:")));
    assert.ok(parsed.segments.some((s) => s.sourceText.includes("Body text")));
  });

  it("segments list items and table cells separately", () => {
    const input = [
      "- First item",
      "- Second item",
      "",
      "| A | B |",
      "| --- | --- |",
      "| one | two |",
      "",
    ].join("\n");
    const parsed = markdownParser.parse(input);
    const texts = parsed.segments.map((s) => s.sourceText);
    assert.ok(texts.includes("First item"));
    assert.ok(texts.includes("Second item"));
    assert.ok(texts.includes("A") || texts.includes(" one") || texts.includes("one"));
    assert.ok(texts.some((t) => t.includes("one")));
    assert.ok(texts.some((t) => t.includes("two")));
  });

  it("keeps links and inline code inside segment text", () => {
    const input = "See [docs](https://example.com) and `code`.\n";
    const parsed = markdownParser.parse(input);
    assert.ok(parsed.segments.some((s) => s.sourceText.includes("[docs](https://example.com)")));
    assert.ok(parsed.segments.some((s) => s.sourceText.includes("`code`")));
  });

  it("round-trips identity without translations", () => {
    const input = [
      "---",
      "slug: keep-me",
      "---",
      "",
      "# Title",
      "",
      "Hello [link](https://ex.com) and `x`.",
      "",
      "- Item one",
      "- Item two",
      "",
      "```js",
      "const x = 1;",
      "```",
      "",
      "| H1 | H2 |",
      "| --- | --- |",
      "| c1 | c2 |",
      "",
    ].join("\n");
    const parsed = markdownParser.parse(input);
    const identity = new Map(parsed.segments.map((s) => [s.orderIndex, s.sourceText]));
    const out = markdownParser.serialize(parsed.skeleton, identity);
    assert.equal(out, input.endsWith("\n") ? input : `${input}\n`);
  });

  it("round-trips translations through serialize", () => {
    const input = "Hello world.\n\nGoodbye.\n";
    const parsed = markdownParser.parse(input);
    const map = new Map();
    for (const seg of parsed.segments) {
      map.set(seg.orderIndex, `[fr] ${seg.sourceText}`);
    }
    const out = markdownParser.serialize(parsed.skeleton, map);
    assert.match(out, /\[fr\] Hello/);
    assert.match(out, /\[fr\] Goodbye/);
  });

  it("returns the markdown parser from getParser", () => {
    assert.equal(getParser("markdown").format, "markdown");
  });

  it("preserves VitePress ::: containers, $$ math, hard breaks, and setext (NEW-01)", () => {
    const input = [
      "# T",
      "",
      "::: tip",
      "Use test keys while you build.",
      ":::",
      "",
      "Line one.  ",
      "Line two.",
      "",
      "$$",
      "E = mc^2",
      "$$",
      "",
      "Big title",
      "=========",
      "",
    ].join("\n");

    const parsed = markdownParser.parse(input);
    const texts = parsed.segments.map((s) => s.sourceText);
    assert.ok(!texts.some((t) => t.includes(":::")));
    assert.ok(!texts.some((t) => t.trim() === "$$" || t.includes("E = mc^2")));
    assert.ok(texts.some((t) => /Use test keys/.test(t)));
    assert.ok(texts.some((t) => /Big title/.test(t)));
    assert.ok(!texts.some((t) => /^=+$/.test(t.trim())));

    const identity = new Map(parsed.segments.map((s) => [s.orderIndex, s.sourceText]));
    const out = markdownParser.serialize(parsed.skeleton, identity);
    assert.match(out, /::: tip\nUse test keys while you build\.\n:::/);
    assert.match(out, /\$\$\nE = mc\^2\n\$\$/);
    assert.match(out, /Big title\n=========/);
    // Hard break: trailing two spaces before newline preserved between lines.
    assert.match(out, /Line one\.\s{2}\nLine two\./);
  });

  it("keeps HTML tags, task-list markers, and thematic breaks raw (#55)", () => {
    const input = [
      "# T",
      "",
      '<div class="x">',
      "Inside div.",
      "</div>",
      "",
      "- [ ] Task open",
      "- [x] Task done",
      "",
      "***",
      "",
    ].join("\n");
    const parsed = markdownParser.parse(input);
    assert.deepEqual(parsed.segments.map((s) => s.sourceText), [
      "T",
      "Inside div.",
      "Task open",
      "Task done",
    ]);

    const fake = new Map(parsed.segments.map((s) => [s.orderIndex, `FR: ${s.sourceText}`]));
    const out = markdownParser.serialize(parsed.skeleton, fake);
    assert.match(out, /<div class="x">\nFR: Inside div\.\n<\/div>/);
    assert.match(out, /- \[ \] FR: Task open\n- \[x\] FR: Task done/);
    assert.match(out, /\n\*\*\*\n/);
    assert.doesNotMatch(out, /FR: <div/);
    assert.doesNotMatch(out, /FR: \*\*\*/);
  });

  it("keeps spaced thematic breaks raw and preserves setext headings (#55)", () => {
    for (const rule of ["***", "___", "* * *", "- - -"]) {
      const parsed = markdownParser.parse(`Before.\n\n${rule}\n\nAfter.\n`);
      assert.deepEqual(parsed.segments.map((s) => s.sourceText), ["Before.", "After."]);
      const identity = new Map(parsed.segments.map((s) => [s.orderIndex, s.sourceText]));
      assert.ok(markdownParser.serialize(parsed.skeleton, identity).includes(rule));
    }

    const setext = markdownParser.parse("Big title\n=======\n\nBody.\n");
    assert.ok(setext.segments.some((s) => s.sourceText === "Big title"));
    const out = markdownParser.serialize(
      setext.skeleton,
      new Map(setext.segments.map((s) => [s.orderIndex, s.sourceText])),
    );
    assert.match(out, /Big title\n=======/);
  });

  it("quotes frontmatter values that would break YAML (PG-23)", () => {
    const input = ["---", "description: Install it", "---", "", "Body.", ""].join("\n");
    const parsed = markdownParser.parse(input);
    const map = new Map();
    for (const seg of parsed.segments) {
      map.set(
        seg.orderIndex,
        seg.sourceText === "Install it" ? "Démarrage : installation" : `[fr] ${seg.sourceText}`,
      );
    }
    const out = markdownParser.serialize(parsed.skeleton, map);
    assert.match(out, /description:\s*"Démarrage : installation"/);
  });

  it("unescapes quoted front matter and keeps YAML string scalars quoted (#58)", () => {
    const input = [
      "---",
      "title: 'It''s fine'",
      'description: "Say \\"hi\\""',
      'sidebar_label: "2024"',
      "---",
      "",
      "Body.",
      "",
    ].join("\n");
    const parsed = markdownParser.parse(input);
    const texts = parsed.segments.map((s) => s.sourceText);
    assert.deepEqual(
      texts.filter((t) => t !== "Body."),
      ["It's fine", 'Say "hi"', "2024"],
    );

    const identity = new Map(parsed.segments.map((s) => [s.orderIndex, s.sourceText]));
    const out = markdownParser.serialize(parsed.skeleton, identity);
    assert.match(out, /title:\s*"It's fine"/);
    assert.match(out, /description:\s*"Say \\"hi\\""/);
    assert.match(out, /sidebar_label:\s*"2024"/);

    // Re-parse: segment text must stay the real strings (not doubled escapes).
    const again = markdownParser.parse(out);
    assert.deepEqual(
      again.segments.map((s) => s.sourceText).filter((t) => t !== "Body."),
      ["It's fine", 'Say "hi"', "2024"],
    );
  });

  it("quotes YAML bool/null-like front matter strings on serialize (#58)", () => {
    for (const value of ["true", "null", "yes", "FALSE", "~"]) {
      const input = ["---", `title: "${value}"`, "---", "", "Body.", ""].join("\n");
      const parsed = markdownParser.parse(input);
      assert.ok(parsed.segments.some((s) => s.sourceText === value));
      const identity = new Map(parsed.segments.map((s) => [s.orderIndex, s.sourceText]));
      const out = markdownParser.serialize(parsed.skeleton, identity);
      assert.match(out, new RegExp(String.raw`title:\s*"${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    }
  });
});

for (const eol of ["\n", "\r\n"]) {
  it(`warns on unclosed display math and translates the rest (${JSON.stringify(eol)})`, () => {
    const input = ["# T", "", "Intro.", "", "$$", "E = mc^2", "",
      "## Next section", "", "More text here.", ""].join(eol);
    const parsed = markdownParser.parse(input);
    assert.deepEqual(parsed.warnings, [
      "unclosed $$ math block at line 5; treating following content as text",
    ]);
    assert.deepEqual(parsed.segments.map(s => s.sourceText),
      ["T", "Intro.", "E = mc^2", "Next section", "More text here."]);
    const identity = new Map(parsed.segments.map(s => [s.orderIndex, s.sourceText]));
    assert.equal(markdownParser.serialize(parsed.skeleton, identity), input);
    const translations = new Map(parsed.segments.map(s => [s.orderIndex, `[fr] ${s.sourceText}`]));
    const out = markdownParser.serialize(parsed.skeleton, translations);
    assert.ok(out.includes(`$$${eol}[fr] E = mc^2`));
    assert.ok(out.includes("## [fr] Next section"));
    assert.ok(out.includes("[fr] More text here."));
  });
}

it("warns on an isolated math opener at EOF", () => {
  const parsed = markdownParser.parse("$$");
  assert.equal(parsed.warnings.length, 1);
  assert.match(parsed.warnings[0], /line 1/);
  assert.deepEqual(parsed.segments, []);
  assert.equal(markdownParser.serialize(parsed.skeleton, new Map()), "$$\n");
});

it("keeps a closed math block raw when its closer is the last line", () => {
  const input = "$$\nE = mc^2\n$$";
  const parsed = markdownParser.parse(input);
  assert.equal(parsed.warnings, undefined);
  assert.deepEqual(parsed.segments, []);
  assert.equal(markdownParser.serialize(parsed.skeleton, new Map()), input + "\n");
});
