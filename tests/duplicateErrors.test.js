const test = require("node:test");
const assert = require("node:assert/strict");
const { isDuplicateKeyError, duplicatePlayerMessage } = require("../src/lib/duplicateErrors.js");

test("isDuplicateKeyError recognises only Mongo code 11000", () => {
    assert.equal(isDuplicateKeyError({ code: 11000 }), true);
    assert.equal(isDuplicateKeyError({ code: 11001 }), false);
    assert.equal(isDuplicateKeyError(new Error("boom")), false);
    assert.equal(isDuplicateKeyError(null), false);
    assert.equal(isDuplicateKeyError(undefined), false);
});

test("duplicatePlayerMessage names the conflicting player", () => {
    assert.equal(
        duplicatePlayerMessage("  Ada Lovelace "),
        'A player named "Ada Lovelace" already exists for this user in this organization.',
    );
});

test("duplicatePlayerMessage falls back when no name is known", () => {
    assert.equal(duplicatePlayerMessage(undefined), "A player already exists for this user in this organization.");
    assert.equal(duplicatePlayerMessage("   "), "A player already exists for this user in this organization.");
});
