import { starFills } from "@/lib/store/starRating";

const ICONS = {
    full: "fa-solid fa-star",
    half: "fa-solid fa-star-half-stroke",
    empty: "fa-regular fa-star",
};

/**
 * The template's `ul.star-rating` with full / half / empty stars.
 * @param {{ value: number, label?: string, style?: object }} props
 */
export default function StarRating({ value, label, style }) {
    const rounded = Math.round((Number.isFinite(value) ? value : 0) * 10) / 10;
    return (
        <ul className="star-rating" aria-label={label || `Rated ${rounded} out of 5`} style={style}>
            {starFills(value).map((fill, i) => (
                <li key={i}><i className={ICONS[fill]} aria-hidden="true"></i></li>
            ))}
        </ul>
    );
}
