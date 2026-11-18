import { redirect } from "next/navigation";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import CheckoutView from "@/components/store/CheckoutView";
import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import { getCurrentUser } from "@/lib/auth";
import { getStoreSettings } from "@/lib/store/settings";
import { arrivalLabel } from "@/lib/store/shippingDates";

export const metadata = { title: "Checkout | FlagMag" };
export const dynamic = "force-dynamic";

// The login token carries no phone number, so look it up to prefill the form.
async function loadPhone(userId) {
    try {
        await dbConnect();
        const doc = await User.findById(userId).select("phone").lean();
        return (doc && doc.phone) || "";
    } catch (err) {
        console.error("[checkout] phone prefill failed:", err);
        return "";
    }
}

export default async function CheckoutPage() {
    const user = await getCurrentUser();
    if (!user) redirect("/login?redirect=/checkout");

    const settings = await getStoreSettings();
    const now = new Date();
    const methods = settings.shippingMethods
        .filter((m) => m.active)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((m) => ({ id: String(m._id), name: m.name, type: m.type, price: m.price, arrival: arrivalLabel(m, now) }));

    return (
        <>
            <Header />
            <CheckoutView
                user={{ name: user.name || "", email: user.email || "", phone: await loadPhone(user.id) }}
                methods={methods}
                giftWrap={{ enabled: settings.giftWrap.enabled, price: settings.giftWrap.price }}
            />
            <Footer />
        </>
    );
}
