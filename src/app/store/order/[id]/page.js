import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { getCurrentUser } from "@/lib/auth";
import { HEX_ID_RE } from "@/lib/store/apiResponse";
import { STATUS_LABELS } from "@/lib/store/orderStatus";

export const metadata = { title: "Your Order | FlagMag" };
export const dynamic = "force-dynamic";

const FALLBACK_IMAGE = "/assets/images/product1.jpg";
const NOTE_STYLE = { fontSize: 13, margin: "6px 0 0" };
const CELL_STYLE = { borderBottom: 0, paddingTop: 0 };
// style.css paints every link var(--bs-dark), which vanishes on the dark cart table.
const NAME_LINK_STYLE = { color: "inherit" };
const BLOCK_STYLE = { marginTop: 24 };

const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;

function OrderLine({ line }) {
    return (
        <>
            <tr>
                <td>
                    <div className="image-area">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={line.image || FALLBACK_IMAGE} alt={line.name} />
                    </div>
                    <div className="cnt-area">
                        <h4>{line.slug ? <Link href={`/store/${line.slug}`} style={NAME_LINK_STYLE}>{line.name}</Link> : line.name}</h4>
                    </div>
                </td>
                <td>{line.color}</td>
                <td>{line.size}</td>
                <td>{line.qty}</td>
                <td>{money(line.unitPrice * line.qty)}</td>
            </tr>
            {line.backorderedQty > 0 && (
                <tr>
                    <td colSpan={5} style={CELL_STYLE}>
                        <p style={NOTE_STYLE}>{line.backorderedQty} on back-order — ships when restocked</p>
                    </td>
                </tr>
            )}
        </>
    );
}

function Destination({ fulfillment }) {
    if (fulfillment.type === "pickup" && fulfillment.pickup) {
        const { city, state } = fulfillment.pickup;
        return <p>Pickup in {city}, {state} — Pickup details will be emailed to you.</p>;
    }
    const a = fulfillment.address;
    if (!a) return null;
    const streetLine = [a.houseNo, a.street].filter(Boolean).join(" ");
    return (
        <p>
            {a.fullAddress}<br />
            {streetLine && <>{streetLine}<br /></>}
            {a.city}, {a.state} {a.zip}<br />
            United States
        </p>
    );
}

function Totals({ order }) {
    const t = order.totals;
    return (
        <ul>
            <li><span>Subtotal</span><span>{money(t.subtotal)}</span></li>
            {t.discount > 0 && (
                <li><span>Discount{order.coupon ? ` (${order.coupon.code})` : ""}</span><span>-{money(t.discount)}</span></li>
            )}
            {t.giftWrap > 0 && <li><span>Gift wrap</span><span>{money(t.giftWrap)}</span></li>}
            <li><span>Shipping</span><span>{money(t.shipping)}</span></li>
            <li><span>Tax</span><span>{money(t.tax)}</span></li>
            <li><hr /></li>
            <li className="total"><span>Total</span><span>{money(t.total)}</span></li>
        </ul>
    );
}

async function loadOwnOrder(id, userId) {
    await dbConnect();
    const order = await Order.findById(id).lean();
    return order && String(order.user) === String(userId) ? order : null;
}

export default async function OrderConfirmationPage({ params }) {
    const { id } = await params;
    if (!HEX_ID_RE.test(id || "")) notFound();
    const user = await getCurrentUser();
    if (!user) redirect(`/login?redirect=/store/order/${id}`);
    const order = await loadOwnOrder(id, user.id);
    if (!order) notFound();

    const { contact, fulfillment } = order;
    const hasBackorder = order.items.some((l) => l.backorderedQty > 0);
    return (
        <>
            <Header />
            <section className="cart-section section-padding">
                <div className="container">
                    <div className="row">
                        <div className="col-xl-8 col-xxl-8">
                            <div className="cart-item-area">
                                <h2>Order {order.number} <span>({STATUS_LABELS[order.status] || order.status})</span></h2>
                                {order.status === "pending_payment" && <p>We haven&apos;t received the payment for this order yet.</p>}
                                {hasBackorder && <p>Some items are on back-order and will ship when restocked.</p>}
                                <table className="table">
                                    <thead>
                                        <tr>
                                            <th>Product Name</th>
                                            <th>color</th>
                                            <th>Size</th>
                                            <th>Quantity</th>
                                            <th>Price</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {order.items.map((line) => <OrderLine key={String(line.variantId)} line={line} />)}
                                    </tbody>
                                </table>
                                <div style={BLOCK_STYLE}>
                                    <h4>{fulfillment.type === "pickup" ? "Pickup" : "Delivery address"}</h4>
                                    <p>Method: {fulfillment.methodName}</p>
                                    <Destination fulfillment={fulfillment} />
                                </div>
                                <div style={BLOCK_STYLE}>
                                    <h4>Contact</h4>
                                    <p>{contact.name}<br />{contact.phone}<br />{contact.email}</p>
                                </div>
                            </div>
                        </div>
                        <div className="col-xl-4 col-xxl-4">
                            <div className="order-summary">
                                <h4>Order Summary</h4>
                                <Totals order={order} />
                                <Link href="/store" className="btn btn-primary w-100">Continue shopping</Link>
                            </div>
                        </div>
                    </div>
                </div>
            </section>
            <Footer />
        </>
    );
}
