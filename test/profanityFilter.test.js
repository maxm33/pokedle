const test = require("node:test");
const assert = require("node:assert/strict");
const { containsUsernameProfanity } = require("../lib/profanityFilter");

test("detects profane usernames", () => {
  assert.equal(containsUsernameProfanity("shithead"), true);
  assert.equal(containsUsernameProfanity("f4ck"), true);
});

test("allows clean usernames", () => {
  assert.equal(containsUsernameProfanity("Pikachu Trainer"), false);
});
