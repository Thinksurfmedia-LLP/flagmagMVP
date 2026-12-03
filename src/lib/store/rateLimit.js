// In-memory fixed-window rate limiter (pure). One instance per process; resets on restart.

const SWEEP_AT = 1000;

/**
 * @param {{ limit: number, windowMs: number }} options
 * @returns {{ hit(key: string, now?: number): boolean }} hit() returns true when the call is allowed.
 */
function createRateLimiter({ limit, windowMs }) {
    const buckets = new Map(); // key -> { count, start }

    // Drop expired windows so the map can't grow without bound.
    const sweep = (now) => {
        for (const [key, b] of buckets) {
            if (now - b.start >= windowMs) buckets.delete(key);
        }
    };

    function hit(key, now = Date.now()) {
        if (buckets.size >= SWEEP_AT) sweep(now);
        const bucket = buckets.get(key);
        if (!bucket || now - bucket.start >= windowMs) {
            buckets.set(key, { count: 1, start: now });
            return true;
        }
        if (bucket.count >= limit) return false;
        buckets.set(key, { count: bucket.count + 1, start: bucket.start });
        return true;
    }

    return { hit };
}

module.exports = { createRateLimiter };
