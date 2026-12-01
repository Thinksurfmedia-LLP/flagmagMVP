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
