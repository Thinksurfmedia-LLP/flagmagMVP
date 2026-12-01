const test = require("node:test");
const assert = require("node:assert/strict");
const {
    MAX_NAME_PART_LENGTH,
    validatePlayerName,
    parseOrganizationId,
    newPersonDocument,
    duplicateNameMessage,
} = require("../src/lib/playerIdentity");

const ORG = "a".repeat(24);

test("validatePlayerName trims both parts and joins them", () => {
    const { values, errors } = validatePlayerName({ firstName: "  Mary  Ann ", lastName: " Lee " });
    assert.deepEqual(errors, {});
    assert.deepEqual(values, { name: "Mary Ann Lee" });
});

test("validatePlayerName requires both first and last name", () => {
    const { errors } = validatePlayerName({ firstName: "   ", lastName: "" });
    assert.match(errors.firstName, /required/);
    assert.match(errors.lastName, /required/);
});

test("validatePlayerName rejects non-object bodies", () => {
    assert.match(validatePlayerName(null).errors.firstName, /required/);
    assert.match(validatePlayerName("Jo Lee").errors.firstName, /required/);
});

test("validatePlayerName limits each part's length", () => {
    const long = "x".repeat(MAX_NAME_PART_LENGTH + 1);
    const { errors } = validatePlayerName({ firstName: long, lastName: "Lee" });
    assert.match(errors.firstName, /50 characters/);
    assert.equal(errors.lastName, undefined);
});

test("validatePlayerName requires letters", () => {
    const { errors } = validatePlayerName({ firstName: "123", lastName: "--" });
    assert.match(errors.firstName, /letters/);
    assert.match(errors.lastName, /letters/);
});

test("validatePlayerName accepts non-ASCII letters", () => {
    const { values, errors } = validatePlayerName({ firstName: "José", lastName: "Müller" });
    assert.deepEqual(errors, {});
    assert.equal(values.name, "José Müller");
});

test("parseOrganizationId allows empty and valid ids, rejects junk", () => {
    assert.deepEqual(parseOrganizationId(undefined), { ok: true, value: null });
    assert.deepEqual(parseOrganizationId(""), { ok: true, value: null });
    assert.deepEqual(parseOrganizationId(` ${ORG} `), { ok: true, value: ORG });
    assert.equal(parseOrganizationId("{ $ne: 1 }").ok, false);
    assert.equal(parseOrganizationId(42).ok, false);
});

test("newPersonDocument is a normal record with no login", () => {
    const doc = newPersonDocument({ name: "Mike Zimmerman", organization: ORG });
    assert.deepEqual(doc, {
        name: "Mike Zimmerman",
        organization: ORG,
        user: null,
        status: "free_agent",
        legacyArchive: false,
    });
});

test("duplicateNameMessage explains the 409 without echoing input", () => {
    assert.match(duplicateNameMessage(), /already exists in this organization/);
});

const { sameNamePattern, newPersonBlocker, splitPlayerName } = require("../src/lib/playerIdentity");

test("sameNamePattern matches the name case-insensitively and escapes regex characters", () => {
    const filter = sameNamePattern("Mike Zimmerman", ORG);
    assert.equal(filter.organization, ORG);
    assert.equal(filter.name.$options, "i");
    assert.ok(new RegExp(filter.name.$regex, "i").test("mike zimmerman"));
    assert.ok(!new RegExp(filter.name.$regex, "i").test("Mike Zimmerman Jr"));

    const odd = sameNamePattern("J.D. (Jo)", null);
    assert.equal(odd.organization, null);
    assert.ok(new RegExp(odd.name.$regex, "i").test("j.d. (jo)"));
    assert.ok(!new RegExp(odd.name.$regex, "i").test("JXD (Jo)"));
});

test("newPersonBlocker allows an empty, login-less person", () => {
    const counts = { statLines: 0, gameStats: 0, plays: 0, awards: 0, merges: 0, rosters: 0, registry: 0 };
    assert.equal(newPersonBlocker({ user: null, counts }), null);
});

test("newPersonBlocker refuses a person with a login or any history", () => {
    const empty = { statLines: 0, gameStats: 0, plays: 0, awards: 0, merges: 0, rosters: 0, registry: 0 };
    assert.match(newPersonBlocker({ user: "u1", counts: empty }), /login/);
    assert.match(newPersonBlocker({ user: null, counts: { ...empty, gameStats: 2 } }), /stats or games/);
    assert.match(newPersonBlocker({ user: null, counts: { ...empty, rosters: 1 } }), /team roster/);
    assert.match(newPersonBlocker({ user: null, counts: { ...empty, merges: 1 } }), /merge/);
});

test("splitPlayerName splits on the first space and keeps the rest as the last name", () => {
    assert.deepEqual(splitPlayerName("Mary Ann Lee"), { firstName: "Mary", lastName: "Ann Lee" });
    assert.deepEqual(splitPlayerName("  Cher "), { firstName: "Cher", lastName: "" });
    assert.deepEqual(splitPlayerName(""), { firstName: "", lastName: "" });
});
