import { expect, test } from "bun:test";
import { redactSecrets } from "./guard";

test.each([
  ["Groq key", "my key is gsk_abcdEFGH1234ijklMNOP5678qrstUVWX ok", "my key is [hidden] ok"],
  ["OpenAI key", "use sk-proj-AbC123dEf456GhI789jKl012 now", "use [hidden] now"],
  ["short sk- key", "sk-abcdefghij0123456789", "[hidden]"],
  ["GitHub token", "token ghp_1234567890abcdefghijABCDEFGHIJ123456.", "token [hidden]."],
  ["GitHub OAuth token", "gho_16C7e42F292c6912E7710c838347Ae178B4a", "[hidden]"],
  ["GitHub fine-grained token", "github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz", "[hidden]"],
  ["Zhipu GLM key", "glm 0123456789abcdef0123456789abcdef.AbCdEfGhIjKlMnOp ok", "glm [hidden] ok"],
  ["AWS access key", "AKIAIOSFODNN7EXAMPLE is it", "[hidden] is it"],
  [
    "JWT",
    "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    "Bearer [hidden]",
  ],
  [
    "PEM private key",
    "here:\n-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA1234\nabcd==\n-----END RSA PRIVATE KEY-----\ndone",
    "here:\n[hidden]\ndone",
  ],
  ["generic long token", "secret=a8f5f167f44f4964e6c998dee827110c99 end", "secret=[hidden] end"],
  ["in a URL query", "https://api.example.com/v1?token=Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg0FeDc", "https://api.example.com/v1?token=[hidden]"],
] as const)("hides a %s", (_, input, expected) => {
  expect(redactSecrets(input)).toBe(expected);
});

test.each([
  "Hey! I’m Reze. 25 multiplied by 48 is 1,200.",
  "PostgreSQL is a client-server database; SQLite is a single file.",
  "Visit https://www.example.com/docs/getting-started?page=2#intro for more.",
  "Pneumonoultramicroscopicsilicovolcanoconiosis is a very long word.",
  "supercalifragilisticexpialidocious_and_more_letters_only_here",
  "Call me at 555-123-4567 or read version 1.2.3 at 10:30.",
  "The skill set and task-oriented tasks matter.",
  "Dates like 2026-12-05 and ids like order_12345 are fine.",
  "",
])("leaves normal text alone: %p", (text) => {
  expect(redactSecrets(text)).toBe(text);
});
