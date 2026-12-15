// Typed error carried from storefront helpers to the route layer, which maps
// it onto the storefront envelope ({ success:false, error, code, ...extra }).

class StorefrontError extends Error {
    constructor(code, status, message, extra = {}) {
        super(message);
        this.name = "StorefrontError";
        this.code = code;
        this.status = status;
        this.extra = extra;
    }
}

module.exports = { StorefrontError };
