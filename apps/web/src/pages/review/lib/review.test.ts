import { describe, expect, test } from "bun:test";
import type { Item, ReviewHunk, ReviewMoment } from "@/shared/api";
import {
  AFTER_REVIEW,
  areaOf,
  buildOrder,
  chaptersOf,
  commentPrompt,
  groupMoments,
  momentLabel,
  questionPrompt,
  REVIEW_MARK,
  replyTo,
  shortLabel,
  shownMoment,
} from "./review";

const hunk = (id: string, file: string, add = 1, del = 0, moment?: number): ReviewHunk => ({
  id,
  file,
  status: "modified",
  header: "",
  oldStart: 1,
  newStart: 1,
  lines: ["+x"],
  add,
  del,
  ...(moment != null ? { moment } : {}),
});

const hunks = [
  hunk("h0", "ui/src/App.tsx", 5, 1, 20),
  hunk("h1", "ui/src/review.ts", 40, 0, 12),
  hunk("h2", "ui/src/review.test.ts", 30, 0, 22),
  hunk("h3", "Cargo.lock", 2, 2),
];

describe("chapters", () => {
  test("without a story, hunks group by folder, largest first, tests and routine last", () => {
    const c = chaptersOf({ hunks, story: null });
    expect(c.map((x) => x.title)).toEqual(["ui/src", "Tests and fixtures", "Routine changes"]);
    expect(c[0].add).toBe(45);
    expect(c[0].firstMoment).toBe(12);
  });

  test("a story keeps its order; what it missed goes to Other changes or tests", () => {
    const story = {
      summary: "s",
      chapters: [
        { title: "Review page", why: "w", kind: "main" as const, hunks: ["h1"], cites: [12] },
        { title: "Entry point", why: "", kind: "main" as const, hunks: ["h0"], cites: [] },
      ],
    };
    const c = chaptersOf({ hunks, story });
    expect(c.map((x) => x.title)).toEqual(["Review page", "Entry point", "Tests and fixtures", "Routine changes"]);
  });

  test("a story for an older head still places new hunks of its files", () => {
    const story = { summary: "", head: "old", chapters: [{ title: "App", why: "", kind: "main" as const, hunks: ["h0"], cites: [] }] };
    const c = chaptersOf({ hunks: [...hunks, hunk("h4", "ui/src/App.tsx")], story });
    expect(c[0].hunks.map((h) => h.id)).toEqual(["h0", "h4"]);
  });

  test("build order follows the first moment that wrote each chapter", () => {
    const c = chaptersOf({ hunks, story: null });
    expect(buildOrder(c).map((x) => x.title)).toEqual(["ui/src", "Tests and fixtures", "Routine changes"]);
    const story = {
      summary: "",
      chapters: [
        { title: "A", why: "", kind: "main" as const, hunks: ["h0"], cites: [] },
        { title: "B", why: "", kind: "main" as const, hunks: ["h1"], cites: [] },
      ],
    };
    expect(
      buildOrder(chaptersOf({ hunks, story }))
        .map((x) => x.title)
        .slice(0, 2),
    ).toEqual(["B", "A"]);
  });

  test("areas", () => {
    expect(areaOf("mobile/Crew/Demo/demo.json").kind).toBe("tests");
    expect(areaOf("crates/yardd/tests/pr.rs").kind).toBe("tests");
    expect(areaOf("bun.lock").kind).toBe("routine");
    expect(areaOf("README.md").title).toBe("README.md");
  });
});

describe("timeline", () => {
  const m = (id: number, kind: ReviewMoment["kind"], extra: Partial<ReviewMoment> = {}): ReviewMoment => ({
    id,
    kind,
    at: id * 1000,
    label: `m${id}`,
    ...extra,
  });
  const story = {
    summary: "",
    chapters: [
      { title: "Review page", why: "", kind: "main" as const, hunks: ["h1"], cites: [10] },
      { title: "Entry point", why: "", kind: "main" as const, hunks: ["h0"], cites: [] },
    ],
  };
  const chapters = chaptersOf({ hunks, story });
  const moments = [
    m(10, "you", { text: "Build a review page" }),
    m(11, "attempt", { file: "ui/src/App.tsx", dropped: ["a", "b", "c"] }),
    m(12, "edit", { hunks: ["h1"] }),
    m(15, "agent", { text: "Now the entry point" }),
    m(20, "edit", { hunks: ["h0"] }),
    m(21, "commit", { sha: "abc" }),
    m(30, "you", { text: `${REVIEW_MARK}9, comments: …` }),
    m(31, "agent", { text: "Fixed" }),
  ];

  test("moments sit under the chapter they built; the review's own exchange goes after", () => {
    const g = groupMoments(moments, chapters);
    const key = (title: string) => chapters.find((c) => c.title === title)!.key;
    expect(g.get(10)).toBe(key("Review page"));
    expect(g.get(11)).toBe(key("Entry point"));
    expect(g.get(15)).toBe(key("Entry point"));
    expect(g.get(21)).toBe(key("Entry point"));
    expect(g.get(30)).toBe(AFTER_REVIEW);
    expect(g.get(31)).toBe(AFTER_REVIEW);
  });

  test("only messages, commits, attempts and citations get a row", () => {
    const cited = new Set([15]);
    expect(shownMoment(moments[3], cited, "c0")).toBe(true);
    expect(shownMoment(moments[2], cited, "c0")).toBe(false);
    expect(shownMoment(moments[0], new Set(), "c0")).toBe(true);
    expect(shownMoment(moments[7], new Set(), AFTER_REVIEW)).toBe(true);
  });

  test("labels are a few words", () => {
    expect(shortLabel("Add the iOS bug reporter and fix clipped filters")).toBe("Add the iOS bug…");
    expect(shortLabel(`${REVIEW_MARK}636, comments: name the host`)).toBe("name the host");
    expect(momentLabel({ kind: "you", label: "x", text: `${REVIEW_MARK}636, comments:\n\n1. a` })).toBe("Your comments");
    expect(momentLabel({ kind: "you", label: "x", text: `${REVIEW_MARK}636, a question on "A":` })).toBe("Your question");
  });
});

describe("talking to the session", () => {
  test("prompts name the place and ask for a short answer", () => {
    const q = questionPrompt(636, { chapter: "Bug reporter", file: "a.swift", line: 12, code: "+ let x = 1" }, "");
    expect(q.startsWith(`${REVIEW_MARK}636`)).toBe(true);
    expect(q).toContain("`a.swift` line 12");
    expect(q).toContain("Why this change?");
    const c = commentPrompt(636, [
      { target: { chapter: "Filters" }, text: "Keep the old padding" },
      { target: { chapter: "X", file: "b.ts" }, text: "Rename" },
    ]);
    expect(c).toContain('1. "Filters":');
    expect(c).toContain("2. `b.ts`");
  });

  test("the reply is the first finished answer after the sent message", () => {
    const items: Item[] = [
      { kind: "user", key: "u1", text: "earlier" },
      { kind: "assistant", key: "a1", itemId: "a1", text: "old", streaming: false },
      { kind: "user", key: "u2", text: "Q" },
    ];
    expect(replyTo(items, "nope").state).toBe("unsent");
    expect(replyTo(items, "Q").state).toBe("waiting");
    items.push({ kind: "assistant", key: "a2", itemId: "a2", text: "Because.", streaming: false });
    expect(replyTo(items, "Q")).toEqual({ state: "answered", text: "Because." });
  });
});
