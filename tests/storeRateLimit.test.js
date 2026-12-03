const test = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter } = require("../src/lib/store/rateLimit.js");

const WINDOW = 10 * 60 * 1000;

test("allows 10 hits in the window and blocks the 11th", () => {
    const limiter = createRateLimiter({ limit: 10, windowMs: WINDOW });
    for (let i = 0; i < 10; i++) assert.equal(limiter.hit("u1", 1000 + i), true, `hit ${i + 1}`);
    assert.equal(limiter.hit("u1", 2000), false);
    assert.equal(limiter.hit("u1", 1000 + WINDOW - 1), false);
});

test("allows again once the window has passed", () => {
    const limiter = createRateLimiter({ limit: 10, windowMs: WINDOW });
    for (let i = 0; i < 11; i++) limiter.hit("u1", 1000);
    assert.equal(limiter.hit("u1", 1000 + WINDOW), true);
});

test("keys are counted separately", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: WINDOW });
    assert.equal(limiter.hit("a", 0), true);
    assert.equal(limiter.hit("a", 1), false);
    assert.equal(limiter.hit("b", 1), true);
});

test("each limiter has its own state", () => {
    const one = createRateLimiter({ limit: 1, windowMs: WINDOW });
    const two = createRateLimiter({ limit: 1, windowMs: WINDOW });
    assert.equal(one.hit("a", 0), true);
    assert.equal(two.hit("a", 0), true);
});
