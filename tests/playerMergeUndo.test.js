const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeBlockers, undoBlockers } = require("../src/lib/playerMergePlan");
const { newPersonDocument } = require("../src/lib/playerIdentity");

const ORG = "b".repeat(24);

test("a merge into a newly created person passes the merge checks", () => {
    const target = { _id: "t1", ...newPersonDocument({ name: "Mike Zimmerman", organization: ORG }) };
    const sources = [{ _id: "s1", name: "We Da Best #56 (Winter 2011)", organization: ORG }];
    assert.deepEqual(mergeBlockers({ target, sources, missingSourceIds: [], rosteredSourceIds: new Set() }), []);
});

test("a merge into a newly created person with no organization matches stand-ins without one", () => {
    const target = { _id: "t1", ...newPersonDocument({ name: "Mike Zimmerman", organization: null }) };
    const sources = [{ _id: "s1", name: "Old #1 (Fall 2010)", organization: null }];
    assert.deepEqual(mergeBlockers({ target, sources, missingSourceIds: [], rosteredSourceIds: new Set() }), []);
});

test("undo is allowed when the new person and the merged-away records are as the merge left them", () => {
    assert.deepEqual(undoBlockers({ targetExists: true, targetName: "Mike Zimmerman", sourcesStillExist: false }), []);
});

test("undo is blocked when the kept person was merged or removed later", () => {
    const blockers = undoBlockers({ targetExists: false, targetName: "Mike Zimmerman", sourcesStillExist: false });
    assert.equal(blockers.length, 1);
    assert.match(blockers[0], /Mike Zimmerman was itself merged or removed later/);
});

test("undo falls back to a generic name when the log has none", () => {
    const [message] = undoBlockers({ targetExists: false, targetName: "", sourcesStillExist: false });
    assert.match(message, /^The kept player was itself merged/);
});

test("undo is blocked when the merged-away records already exist again", () => {
    const blockers = undoBlockers({ targetExists: true, targetName: "Mike", sourcesStillExist: true });
    assert.deepEqual(blockers, ["Some of these records already exist again — nothing was changed"]);
});
