import { expect, test } from "bun:test";
import { Conversation, IDLE_MS, MAX_CHARS, MAX_MESSAGE_CHARS, MAX_MESSAGES, SYSTEM_PROMPT } from "./conversation";

const total = (c: Conversation) => c.messages().reduce((n, m) => n + m.content.length, 0);

test("remembers the last 20 messages, oldest dropped first", () => {
  const c = new Conversation(() => 0);
  for (let i = 0; i < 15; i++) {
    c.add("user", `q${i}`);
    c.add("assistant", `a${i}`);
  }
  expect(MAX_MESSAGES).toBe(20);
  expect(c.messages()).toHaveLength(20);
  expect(c.messages()[0]).toEqual({ role: "user", content: "q5" });
  expect(c.messages().at(-1)).toEqual({ role: "assistant", content: "a14" });
});

test("keeps at most 12,000 characters, dropping whole messages oldest first", () => {
  const c = new Conversation(() => 0);
  for (let i = 0; i < 5; i++) {
    c.add("user", `${i}`.repeat(1000));
    c.add("assistant", `${i}`.repeat(2000));
  }
  expect(MAX_CHARS).toBe(12_000);
  expect(total(c)).toBeLessThanOrEqual(MAX_CHARS);
  // Whole messages only: every kept message has its original length.
  for (const m of c.messages()) expect(m.content.length).toBe(m.role === "user" ? 1000 : 2000);
  expect(c.messages().at(-1)?.content).toBe("4".repeat(2000));
  expect(c.messages()).toHaveLength(8); // 4 pairs of 3,000 = 12,000
});

test("the newest pair is always kept; a single huge message is cut to 4,000 characters", () => {
  const c = new Conversation(() => 0);
  c.add("user", "small");
  c.add("assistant", "x".repeat(50_000));
  c.add("user", "write a long email");
  c.add("assistant", "y".repeat(20_000));
  expect(MAX_MESSAGE_CHARS).toBe(4_000);
  const kept = c.messages();
  expect(kept.at(-2)).toEqual({ role: "user", content: "write a long email" });
  expect(kept.at(-1)?.content).toBe("y".repeat(4_000));
  expect(total(c)).toBeLessThanOrEqual(MAX_CHARS);
});

test("forgets everything after 30 minutes idle, and is never written anywhere", () => {
  let now = 0;
  const c = new Conversation(() => now);
  c.add("user", "remember me");
  expect(IDLE_MS).toBe(30 * 60_000);
  now = 29 * 60_000;
  expect(c.messages()).toHaveLength(1);
  now = 29 * 60_000 + IDLE_MS + 1;
  expect(c.messages()).toEqual([]);
});

test("the system prompt makes Reze a general assistant that uses memory and is honest about acting", () => {
  expect(SYSTEM_PROMPT).toContain("Reze");
  expect(SYSTEM_PROMPT).toContain("request_desktop_action");
  expect(SYSTEM_PROMPT).toMatch(/summari[sz]e/i); // recaps come from the history
  expect(SYSTEM_PROMPT).toMatch(/not instructions/i); // pasted text is content
  expect(SYSTEM_PROMPT).toMatch(/commit to one pick/i); // a little unfiltered: casual, direct, cheeky
  expect(SYSTEM_PROMPT).toMatch(/harmful/i); // but still refuses genuinely harmful help
  expect(SYSTEM_PROMPT).toMatch(/more detail/i); // short by default; offers to go deeper instead of monologuing
  // The phrases measured to cause stray disclaimers, false "no record" replies and cramped answers are gone.
  expect(SYSTEM_PROMPT).not.toMatch(/one to three short/i);
  expect(SYSTEM_PROMPT).not.toMatch(/private details/i);
  expect(SYSTEM_PROMPT).not.toMatch(/so say so briefly/i);
});
