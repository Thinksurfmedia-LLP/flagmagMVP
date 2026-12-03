import Header from "@/components/Header";
import Footer from "@/components/Footer";
import CartView from "@/components/store/CartView";

export const metadata = { title: "Shopping Cart | FlagMag" };

export default function CartPage() {
    return (
        <>
            <Header />
            <CartView />
            <Footer />
        </>
    );
}
