// Merge admin-edited variants onto the live DB variants so ids and stock
// decremented by sales survive a product save. Pure CommonJS.

const STOCK_CONFLICT = "Stock changed since you opened this product — reload";

function stripVariantMeta(variants) {
    return variants.map(({ _id, stockOriginal, ...rest }) => rest);
}

/**
 * @param {{_id: string, stock: number}[]} existing plain variants with string _id
 * @param {object[]} incoming normalized variants (with _id and stockOriginal)
 * @returns {{ok: true, value: object[]} | {ok: false, status: 409, error: string}}
 */
function mergeVariants(existing, incoming) {
    const byId = new Map(existing.map((v) => [String(v._id), v]));
    const value = [];
    for (const inc of incoming) {
        const { _id, stockOriginal, ...fields } = inc;
        const current = _id ? byId.get(_id) : undefined;
        if (!current) {
            value.push(fields);
            continue;
        }
        if (inc.stock === stockOriginal) {
            value.push({ ...fields, _id, stock: current.stock });
        } else if (current.stock === stockOriginal) {
            value.push({ ...fields, _id });
        } else {
            return { ok: false, status: 409, error: STOCK_CONFLICT };
        }
    }
    return { ok: true, value };
}

module.exports = { mergeVariants, stripVariantMeta, STOCK_CONFLICT };
