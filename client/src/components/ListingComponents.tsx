import { useEffect, useId, useRef, useState } from "react";
import type { PreviewListing } from "../data/listings";
import type { TranslationKey } from "../i18n/translations";
import { apiImageRequest } from "../api/client";
import { getCachedImage } from "../api/image-cache";
import { Icon, SurfaceCard } from "./SharedUI";

export type FilterOption = { value: string; label: string };

export function ListingImage({ url, alt, className, t }: {
  url: string;
  alt: string;
  className: string;
  t: (key: TranslationKey) => string;
}) {
  const isProtectedListingImage = url.startsWith("/listings/") || url.startsWith("/admin/listings/");
  const [source, setSource] = useState(isProtectedListingImage ? "" : url);
  const [shouldLoad, setShouldLoad] = useState(!isProtectedListingImage);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const placeholderRef = useRef<HTMLDivElement | null>(null);

  // Defer loading protected images until they're near the viewport.
  useEffect(() => {
    if (!isProtectedListingImage || shouldLoad) return;

    const target = imgRef.current || placeholderRef.current;
    if (!target) return;

    // Fallback for browsers without IntersectionObserver: load immediately.
    if (typeof IntersectionObserver === "undefined") {
      setShouldLoad(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" }, // Load when within 200px of viewport
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [isProtectedListingImage, shouldLoad]);

  useEffect(() => {
    if (!shouldLoad) return;

    let active = true;
    let objectUrl: string | undefined;

    if (!isProtectedListingImage) {
      setSource(url);
      return;
    }

    setSource("");
    void getCachedImage(url, apiImageRequest).then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setSource(objectUrl);
    }).catch(() => {
      if (active) setSource("");
    });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, isProtectedListingImage, shouldLoad]);

  return source
    ? <img ref={imgRef} src={source} alt={alt} className={className} loading="lazy" />
    : <div ref={placeholderRef} role="img" aria-label={t("imageUnavailable")} className={`${className} animate-shimmer bg-(--nm-hover)`} />;
}

export function FilterDropdown({
  label,
  value,
  options,
  onChange,
  variant = "filter",
  invalid = false,
  describedBy,
}: {
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  variant?: "filter" | "form" | "sort";
  invalid?: boolean;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, options.findIndex((option) => option.value === value)));
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const selectedOption = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    optionRefs.current[activeIndex]?.focus();
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [activeIndex, open]);

  const openAt = (index: number) => {
    setActiveIndex(index);
    setOpen(true);
  };
  const moveActive = (index: number) => {
    const nextIndex = (index + options.length) % options.length;
    setActiveIndex(nextIndex);
    optionRefs.current[nextIndex]?.focus();
  };
  const closeAndFocusTrigger = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={rootRef} className="relative min-w-0">
      <span id={`${id}-label`} className={`${variant === "sort" ? "sr-only" : `block font-semibold ${variant === "form" ? "text-xs text-(--nm-secondary)" : "mb-1 text-[11px] font-medium text-(--nm-muted)"}`}`}>{label}</span>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-labelledby={`${id}-label ${id}-value`}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-required={variant === "form" || undefined}
        onClick={() => (open ? setOpen(false) : openAt(selectedIndex))}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            openAt(selectedIndex);
          }
        }}
        className={`flex min-w-0 items-center justify-between gap-1.5 text-left text-(--nm-text) outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand-500/30 ${variant === "form" ? "mt-2 h-10 w-full rounded-xl border border-(--nm-border) bg-(--nm-surface) px-3 text-sm font-normal [@media(hover:hover)]:hover:bg-(--nm-hover) focus-visible:border-brand-500" : variant === "sort" ? "h-8 w-auto rounded-md border border-transparent bg-transparent pl-2 text-[12.5px] font-semibold text-(--nm-secondary) [@media(hover:hover)]:hover:bg-(--nm-hover) focus-visible:border-brand-500" : "h-9 w-full rounded-lg border border-(--nm-border) bg-(--nm-surface-subtle) px-2 text-[11px] font-medium [@media(hover:hover)]:hover:bg-(--nm-hover) focus-visible:border-brand-500"} ${invalid ? "border-(--nm-danger)" : ""}`}
      >
        <span id={`${id}-value`} className="truncate">{selectedOption.label}</span>
        <Icon name="chevron" className={`h-4 w-4 shrink-0 transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      {open && (
        <div
          id={`${id}-options`}
          role="listbox"
          aria-labelledby={`${id}-label`}
          className={`nm-popover absolute ${variant === "sort" ? "right-0 origin-top-right" : "left-0 origin-top-left"} top-full z-30 mt-1 max-h-52 w-max min-w-full max-w-[calc(100vw-48px)] overflow-y-auto rounded-lg border border-(--nm-border) bg-(--nm-surface-raised) p-1 shadow-lg`}
        >
          {options.map((option, index) => (
            <button
              key={option.value}
              ref={(element) => { optionRefs.current[index] = element; }}
              type="button"
              role="option"
              aria-selected={option.value === value}
              tabIndex={index === activeIndex ? 0 : -1}
              onClick={() => {
                onChange(option.value);
                closeAndFocusTrigger();
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  moveActive(index + 1);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  moveActive(index - 1);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  moveActive(0);
                } else if (event.key === "End") {
                  event.preventDefault();
                  moveActive(options.length - 1);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  closeAndFocusTrigger();
                }
              }}
              className={`block w-full truncate rounded-md px-2.5 py-2 text-left ${variant === "form" ? "text-sm" : "text-[11px]"} font-medium text-(--nm-text) outline-none hover:bg-(--nm-hover) focus-visible:bg-(--nm-hover) ${option.value === value ? "bg-(--nm-accent-soft) text-(--nm-accent-text)" : ""}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ListingCard({
  listing,
  onDetails,
  t,
  adminMode = false,
  owner = false,
  onEdit,
  onStatusChange,
  onDelete,
}: {
  listing: PreviewListing;
  onDetails: (listing: PreviewListing) => void;
  t: (key: TranslationKey) => string;
  adminMode?: boolean;
  owner?: boolean;
  onEdit?: (listing: PreviewListing) => void;
  onStatusChange?: (listing: PreviewListing) => void;
  onDelete?: (listing: PreviewListing) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);
  const badge = listing.type === "ITEM"
    ? t(listing.condition === "New" ? "new" : "used")
    : t("houseRental");
  const title = listing.type === "ITEM" ? listing.title : t("houseRental");

  return (
    <SurfaceCard as="article" className="relative flex min-h-[124px] min-w-0 gap-2.5 overflow-visible p-2 transition-colors [@media(hover:hover)]:hover:border-[color-mix(in_srgb,var(--nm-text)_24%,transparent)]">
      <ListingImage url={listing.image} alt={listing.title} className="aspect-square w-[31%] shrink-0 self-center rounded-[10px] object-cover" t={t} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col py-0.5 pr-0.5">
        <div className="min-h-0 min-w-0">
          <div className="flex min-w-0 items-start gap-1.5">
            <h3 className="line-clamp-2 min-w-0 flex-1 text-[13px] font-bold leading-[17px] tracking-tight text-(--nm-text)">{title}</h3>
            {listing.type === "ITEM" && <span className="mt-px shrink-0 rounded-full bg-(--nm-accent-soft) px-2 py-0.5 text-[11px] font-bold leading-4 text-(--nm-accent-text)">{badge}</span>}
            {owner && <div ref={menuRef} className="relative -mr-1.5 -mt-1.5 shrink-0">
              <button type="button" aria-label={t("listingActions")} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)} className="flex h-10 w-10 items-center justify-center rounded-full text-(--nm-muted) [@media(hover:hover)]:hover:bg-(--nm-hover) focus-visible:outline-2 focus-visible:outline-brand-500"><Icon name="more" className="h-5 w-5" /></button>
              {menuOpen && <div role="menu" className="nm-popover absolute right-0 top-10 z-20 min-w-32 origin-top-right rounded-xl border border-(--nm-border) bg-(--nm-surface-raised) p-1 shadow-lg">
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onEdit?.(listing); }} className="block w-full rounded-lg px-3 py-2 text-left text-xs font-semibold text-(--nm-text) [@media(hover:hover)]:hover:bg-(--nm-hover)">{t("editListing")}</button>
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onStatusChange?.(listing); }} className="block w-full rounded-lg px-3 py-2 text-left text-xs font-semibold text-(--nm-text) [@media(hover:hover)]:hover:bg-(--nm-hover)">{t(listing.status && listing.status !== "AVAILABLE" ? "markAvailable" : listing.type === "ITEM" ? "markSold" : "markUnavailable")}</button>
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onDelete?.(listing); }} className="block w-full rounded-lg px-3 py-2 text-left text-xs font-semibold text-(--nm-danger) [@media(hover:hover)]:hover:bg-(--nm-hover)">{t("deleteListing")}</button>
              </div>}
            </div>}
          </div>
          <div className="mt-1 flex min-w-0 items-baseline justify-between gap-1">
            <p className="flex min-w-0 items-baseline gap-1 whitespace-nowrap tabular-nums text-[15px] font-extrabold leading-[19px] tracking-tight text-(--nm-text)">
              {listing.price === null ? t("contactForPrice") : `ETB ${listing.price.toLocaleString("en-ET")}`}
              {listing.type === "HOUSE_RENTAL" && <span className="text-[11px] font-medium text-(--nm-muted)">{t("month")}</span>}
            </p>
            {(adminMode || owner) && listing.status && <span className="shrink-0 text-[11px] font-semibold text-(--nm-muted)">{t(listing.status === "SOLD" ? "sold" : listing.status === "UNAVAILABLE" ? "unavailable" : "available")}</span>}
          </div>
          {listing.type === "HOUSE_RENTAL" && <p className="mt-0.5 truncate text-[11px] leading-3.5 text-(--nm-secondary)">{listing.address}</p>}
        </div>
        <div className="mt-auto flex shrink-0 gap-[7px] pt-1">
          {!owner && (listing.sellerUsername ? (
            <a href={`https://t.me/${encodeURIComponent(listing.sellerUsername.replace(/^@/, ""))}`} target="_blank" rel="noopener noreferrer" className="flex h-[34px] w-fit max-w-full min-w-0 flex-none items-center justify-center gap-1 whitespace-nowrap rounded-[10px] bg-(--nm-action) px-2.5 text-[11px] font-bold text-white transition-[color,background-color,transform] duration-150 ease-(--ease-out-ui) [@media(hover:hover)]:hover:bg-(--nm-action-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 active:scale-[0.98] motion-reduce:active:scale-100 active:bg-(--nm-action-hover)">
              <Icon name="send" className="h-3.5 w-3.5" />{t("contact")}
            </a>
          ) : (
            <button type="button" disabled className="flex h-[34px] w-fit max-w-full min-w-0 flex-none items-center justify-center gap-1 whitespace-nowrap rounded-[10px] bg-(--nm-action) px-2.5 text-[11px] font-bold text-white opacity-50" aria-label={t("sellerContactUnavailable")}>
              <Icon name="send" className="h-3.5 w-3.5" />{t("contact")}
            </button>
          ))}
          <button type="button" onClick={() => onDetails(listing)} className="flex h-[34px] w-fit max-w-full min-w-0 flex-none items-center justify-center gap-0.5 rounded-[10px] border border-(--nm-border) bg-transparent px-2.5 text-[11px] font-bold text-(--nm-text) transition-[color,background-color,transform] duration-150 ease-(--ease-out-ui) [@media(hover:hover)]:hover:bg-(--nm-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 active:scale-[0.98] motion-reduce:active:scale-100 active:bg-(--nm-hover)">
            <span className="truncate">{t("viewDetails")}</span><Icon name="chevron" className="h-3.5 w-3.5 shrink-0 max-[350px]:hidden" />
          </button>
        </div>
      </div>
    </SurfaceCard>
  );
}

export function ListingDetailsDialog({
  listing,
  onClose,
  t,
  owner = false,
  confirmDeleteOnOpen = false,
  onDelete,
}: {
  listing: PreviewListing;
  onClose: () => void;
  t: (key: TranslationKey) => string;
  owner?: boolean;
  confirmDeleteOnOpen?: boolean;
  onDelete?: () => Promise<void>;
}) {
  const [confirmDelete, setConfirmDelete] = useState(confirmDeleteOnOpen);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus();
    };
  }, [onClose]);

  async function confirmRemoval() {
    if (!onDelete) return;
    setDeleting(true);
    setDeleteError("");
    try { await onDelete(); } catch { setDeleteError(t("listingDeleteFailed")); setDeleting(false); }
  }
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-(--nm-overlay) px-3 md:items-center" role="presentation" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-labelledby="details-title" onClick={(event) => event.stopPropagation()} className="nm-dialog mb-[max(10px,env(safe-area-inset-bottom))] w-full max-w-[366px] rounded-3xl border border-(--nm-border) bg-(--nm-surface) p-4 shadow-xl md:mb-0 md:max-w-md">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-brand-500">{listing.type === "ITEM" ? t(listing.condition === "New" ? "new" : "used") : t("houseRental")}</p>
            <h2 id="details-title" className="mt-1 text-lg font-bold text-(--nm-text)">{listing.title}</h2>
            <p className="mt-1 tabular-nums text-xl font-extrabold text-(--nm-text)">{listing.price === null ? t("contactForPrice") : `ETB ${listing.price.toLocaleString("en-ET")}`}{listing.type === "HOUSE_RENTAL" && ` ${t("month")}`}</p>
          </div>
          <button ref={closeButtonRef} type="button" onClick={onClose} className="-mr-1 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-(--nm-hover) text-(--nm-muted) transition-colors [@media(hover:hover)]:hover:text-(--nm-text)" aria-label={t("closeDetails")}>
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>
        {listing.address && <p className="mt-3 text-sm text-(--nm-muted)">{listing.address}</p>}
        <p className="mt-3 whitespace-pre-wrap text-sm leading-5 text-(--nm-muted)">{listing.description || t("descriptionUnavailable")}</p>
        {!owner && listing.sellerUsername && <a href={`https://t.me/${encodeURIComponent(listing.sellerUsername.replace(/^@/, ""))}`} target="_blank" rel="noopener noreferrer" className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-(--nm-action) text-sm font-bold text-white transition-colors [@media(hover:hover)]:hover:bg-(--nm-action-hover)">
          <Icon name="send" className="h-4 w-4" />{t("contactSeller")}
        </a>}
        {owner && <div className="mt-4 border-t border-(--nm-border) pt-3">
          {!confirmDelete ? <button type="button" onClick={() => setConfirmDelete(true)} className="h-10 w-full rounded-xl border border-(--nm-danger-border) text-sm font-semibold text-(--nm-danger)">{t("deleteListing")}</button> : <div className="rounded-xl bg-(--nm-danger-soft) p-3">
            <p className="text-sm text-(--nm-text)">{t("confirmDeleteListing")}</p>
            {deleteError && <p role="alert" className="mt-2 text-xs text-(--nm-danger)">{deleteError}</p>}
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" disabled={deleting} onClick={() => { setConfirmDelete(false); setDeleteError(""); }} className="h-9 rounded-lg px-3 text-xs font-semibold text-(--nm-secondary) disabled:opacity-50">{t("cancel")}</button>
              <button type="button" disabled={deleting} onClick={() => void confirmRemoval()} className="h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white disabled:opacity-50">{deleting ? t("deletingListing") : t("deleteListing")}</button>
            </div>
          </div>}
        </div>}
      </section>
    </div>
  );
}

/** Shimmer placeholder matching the exact dimensions of a ListingCard. */
export function ListingCardSkeleton() {
  return (
    <SurfaceCard as="div" className="flex h-[124px] min-w-0 gap-2.5 overflow-hidden p-2" aria-hidden="true">
      {/* Square image block — same w-[31%] as the real card image */}
      <div className="animate-shimmer aspect-square w-[31%] shrink-0 self-center rounded-[10px] bg-(--nm-hover)" />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 py-0.5 pr-0.5">
        {/* Title line */}
        <div className="animate-shimmer h-3.5 w-4/5 rounded-md bg-(--nm-hover)" />
        {/* Second title line (shorter) */}
        <div className="animate-shimmer h-3.5 w-3/5 rounded-md bg-(--nm-hover)" />
        {/* Price line */}
        <div className="animate-shimmer mt-0.5 h-3 w-2/5 rounded-md bg-(--nm-hover)" />
        {/* Button row */}
        <div className="mt-auto flex gap-[7px]">
          <div className="animate-shimmer h-7 w-16 rounded-[10px] bg-(--nm-hover)" />
          <div className="animate-shimmer h-7 w-20 rounded-[10px] bg-(--nm-hover)" />
        </div>
      </div>
    </SurfaceCard>
  );
}
