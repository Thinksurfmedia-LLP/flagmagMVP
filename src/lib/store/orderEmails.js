// Store order emails (pure): each builder returns { subject, html, text }.
// Every interpolated value in the HTML goes through esc().

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);
const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;

const PICKUP_NOTE = "Pickup details will be emailed to you.";
const BACKORDER_NOTE = "on back-order — ships when restocked";
const REASON_LABELS = {
    oversold: "Oversold — stock ran out between checkout and payment",
    amount_mismatch: "PayPal amount didn't match the order total",
    payment_pending: "Payment is pending at PayPal — confirm it there before fulfilling",
    fulfilment_error: "Stock/coupon update failed — check manually",
    payment_unconfirmed: "PayPal result unknown — check PayPal",
};

const variantLabel = (line) => [line.color, line.size].filter(Boolean).join(" / ");

function pickupLine(pickup) {
    return `Pickup in ${pickup.city}, ${pickup.state} — ${PICKUP_NOTE}`;
}

function addressLines(address) {
    const streetLine = [address.houseNo, address.street].filter(Boolean).join(" ");
    return [address.fullAddress, streetLine, `${address.city}, ${address.state} ${address.zip}`, "United States"].filter(Boolean);
}

/** Where the order goes, as plain-text lines. */
function destinationLines(order) {
    const f = order.fulfillment || {};
    if (f.type === "pickup" && f.pickup) return [pickupLine(f.pickup)];
    return f.address ? addressLines(f.address) : [];
}

function totalRows(order) {
    const t = order.totals || {};
    const rows = [["Subtotal", money(t.subtotal)]];
    if (t.discount > 0) rows.push([order.coupon ? `Discount (${order.coupon.code})` : "Discount", `-${money(t.discount)}`]);
    if (t.giftWrap > 0) rows.push(["Gift wrap", money(t.giftWrap)]);
    rows.push([`Shipping (${(order.fulfillment || {}).methodName || ""})`, money(t.shipping)]);
    rows.push(["Tax", money(t.tax)]);
    rows.push(["Total", money(t.total)]);
    return rows;
}

function lineHtml(line) {
    const variant = variantLabel(line);
    const back = line.backorderedQty > 0 ? `<br><em>${esc(line.backorderedQty)} ${esc(BACKORDER_NOTE)}</em>` : "";
    return `<tr><td style="padding:6px 0">${esc(line.name)}${variant ? ` <span style="color:#666">(${esc(variant)})</span>` : ""}${back}</td>`
        + `<td style="padding:6px 8px;text-align:center">${esc(line.qty)} × ${esc(money(line.unitPrice))}</td>`
        + `<td style="padding:6px 0;text-align:right">${esc(money(line.unitPrice * line.qty))}</td></tr>`;
}

function lineText(line) {
    const variant = variantLabel(line);
    const back = line.backorderedQty > 0 ? `\n    ${line.backorderedQty} ${BACKORDER_NOTE}` : "";
    return `- ${line.name}${variant ? ` (${variant})` : ""}: ${line.qty} × ${money(line.unitPrice)} = ${money(line.unitPrice * line.qty)}${back}`;
}

function orderHtml(order) {
    const items = (order.items || []).map(lineHtml).join("");
    const totals = totalRows(order)
        .map(([label, value]) => `<tr><td colspan="2" style="padding:4px 0">${esc(label)}</td><td style="padding:4px 0;text-align:right">${esc(value)}</td></tr>`)
        .join("");
    const destination = destinationLines(order).map(esc).join("<br>");
    const heading = order.fulfillment && order.fulfillment.type === "pickup" ? "Pickup" : "Delivery address";
    return `<table style="width:100%;border-collapse:collapse;font-size:14px">${items}${totals}</table>`
        + `<h3 style="margin:20px 0 6px">${esc(heading)}</h3><p style="margin:0">${destination}</p>`;
}

function orderText(order) {
    const items = (order.items || []).map(lineText).join("\n");
    const totals = totalRows(order).map(([label, value]) => `${label}: ${value}`).join("\n");
    const destination = destinationLines(order).join("\n");
    return `${items}\n\n${totals}\n\n${destination}`;
}

const wrap = (inner) => `<div style="font-family:Arial,sans-serif;color:#222;max-width:640px">${inner}</div>`;

function buyerOrderEmail(order) {
    const name = (order.contact && order.contact.name) || "";
    return {
        subject: `Your FlagMag order ${order.number}`,
        html: wrap(`<h2>Thanks for your order, ${esc(name)}!</h2>`
            + `<p>Order <strong>${esc(order.number)}</strong> is paid. We'll email you again when it ships or is ready for pickup.</p>`
            + orderHtml(order)),
        text: `Thanks for your order, ${name}!\n\nOrder ${order.number} is paid. We'll email you again when it ships or is ready for pickup.\n\n${orderText(order)}\n`,
    };
}

/** adminUrl may be empty (no STORE_SITE_URL configured): the link is then left out. */
function adminOrderEmail(order, adminUrl) {
    const contact = order.contact || {};
    const flagged = Boolean(order.needsReview && order.needsReview.flag);
    const reasons = flagged ? (order.needsReview.reasons || []).map((r) => REASON_LABELS[r] ? `${r}: ${REASON_LABELS[r]}` : r) : [];
    const subject = `${flagged ? "[ACTION NEEDED] " : ""}New store order ${order.number}`;
    const reviewHtml = reasons.length
        ? `<p style="color:#d62828"><strong>Needs review:</strong><br>${reasons.map(esc).join("<br>")}</p>`
        : "";
    const contactHtml = `<p><strong>Buyer:</strong> ${esc(contact.name)}<br>${esc(contact.email)}<br>${esc(contact.phone)}</p>`;
    const linkHtml = adminUrl ? `<p style="margin-top:20px"><a href="${esc(adminUrl)}">Open the order in admin</a></p>` : "";
    const linkText = adminUrl ? `\n\nAdmin: ${adminUrl}` : "";
    return {
        subject,
        html: wrap(`<h2>New store order ${esc(order.number)}</h2>${reviewHtml}${contactHtml}`
            + orderHtml(order)
            + linkHtml),
        text: `New store order ${order.number}\n\n`
            + (reasons.length ? `NEEDS REVIEW:\n${reasons.join("\n")}\n\n` : "")
            + `Buyer: ${contact.name}\n${contact.email}\n${contact.phone}\n\n${orderText(order)}${linkText}\n`,
    };
}

function statusEmail(order) {
    const isPickup = order.status === "ready_for_pickup";
    const headline = isPickup ? "is ready for pickup" : order.status === "shipped" ? "has shipped" : "has been updated";
    const detail = destinationLines(order);
    return {
        subject: `Your FlagMag order ${order.number} ${headline}`,
        html: wrap(`<h2>Your order ${esc(order.number)} ${esc(headline)}</h2><p>${detail.map(esc).join("<br>")}</p>`),
        text: `Your order ${order.number} ${headline}\n\n${detail.join("\n")}\n`,
    };
}

module.exports = { buyerOrderEmail, adminOrderEmail, statusEmail, esc, REASON_LABELS };
