import Link from "next/link";
import { redirect } from "next/navigation";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { getCurrentUser } from "@/lib/auth";
import { formatPrice } from "@/lib/store/pricing";
import { buildMyOrdersFilter, myOrderStatusLabel, itemCount, MY_ORDERS_LIMIT } from "@/lib/store/myOrders";
import styles from "./orders.module.css";

export const metadata = { title: "My Orders | FlagMag" };
export const dynamic = "force-dynamic";

const dateFormat = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "America/New_York",
});

async function loadOrders(userId) {
    await dbConnect();
    const orders = await Order.find(buildMyOrdersFilter(userId))
        .sort({ createdAt: -1 })
        .limit(MY_ORDERS_LIMIT)
        .select("number status needsReview.flag createdAt totals.total items.qty")
        .lean();
    return orders.map((o) => ({
        id: String(o._id),
        number: o.number,
        date: dateFormat.format(new Date(o.createdAt)),
        items: itemCount(o),
        total: formatPrice(Number(o.totals?.total) || 0),
        status: myOrderStatusLabel(o),
    }));
}

function OrdersTable({ orders }) {
    return (
        <table className={styles.table}>
            <thead>
                <tr>
                    <th>Order</th>
                    <th>Date</th>
                    <th>Items</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th><span className="visually-hidden">Actions</span></th>
                </tr>
            </thead>
            <tbody>
                {orders.map((o) => (
                    <tr key={o.id}>
                        <td><Link href={`/store/order/${o.id}`} className={`${styles.link} ${styles.number}`}>{o.number}</Link></td>
                        <td>{o.date}</td>
                        <td>{o.items}</td>
                        <td>{o.total}</td>
                        <td>{o.status}</td>
                        <td><Link href={`/store/order/${o.id}`} className={styles.link}>View</Link></td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function OrderCards({ orders }) {
    return (
        <div className={styles.cards}>
            {orders.map((o) => (
                <div key={o.id} className={styles.card}>
                    <div className={styles.cardRow}>
                        <Link href={`/store/order/${o.id}`} className={`${styles.link} ${styles.number}`}>{o.number}</Link>
                        <span>{o.date}</span>
                    </div>
                    <div className={styles.cardRow}><span className={styles.cardLabel}>Items</span><span>{o.items}</span></div>
                    <div className={styles.cardRow}><span className={styles.cardLabel}>Total</span><span>{o.total}</span></div>
                    <div className={styles.cardRow}><span className={styles.cardLabel}>Status</span><span>{o.status}</span></div>
                    <div className={styles.cardRow}><Link href={`/store/order/${o.id}`} className={styles.link}>View</Link></div>
                </div>
            ))}
        </div>
    );
}

export default async function MyOrdersPage() {
    const user = await getCurrentUser();
    if (!user) redirect("/login?redirect=/store/orders");
    const orders = await loadOrders(user.id);

    return (
        <>
            <Header />

            <section className="wishlist-section section-padding">
                <div className="container">
                    <div className="heading-part">
                        <h2>My Orders</h2>
                        <p>Your FlagMag store orders.</p>
                    </div>
                    {orders.length === 0 ? (
                        <div className={styles.empty}>
                            <p>You haven&apos;t placed any orders yet.</p>
                            <Link href="/store" className="btn btn-primary">Visit the store</Link>
                        </div>
                    ) : (
                        <>
                            <OrdersTable orders={orders} />
                            <OrderCards orders={orders} />
                        </>
                    )}
                </div>
            </section>

            <Footer />
        </>
    );
}
