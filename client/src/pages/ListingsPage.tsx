import { useEffect, useMemo, useRef, useState } from "react";
import { AppearanceControls, BrandMark, Icon, PageTitle, RefreshButton, SurfaceCard, type Theme } from "../components/SharedUI";
import { FilterDropdown, ListingCard, ListingCardSkeleton, ListingDetailsDialog } from "../components/ListingComponents";
import { previewListings, type ListingType, type PreviewListing } from "../data/listings";
import type { Language, Translator } from "../i18n/translations";
import { apiRequest } from "../api/client";
import { toCardListing, type ListingFeedResponse } from "../api/listings";
import { ListingViews } from "./ListingViews";
import { ListingEditor } from "./ProfilePage";
import { deleteListing, updateListingStatus } from "../api/listings";
import { invalidateImages } from "../api/image-cache";

type ViewRoute = { kind: "listing"; listingId: string } | { kind: "seller"; sellerId: string };

function buildFeedParams(type: ListingType, query: string, category: string, condition: string, price: string, sort: "NEWEST" | "OLDEST", cursor?: string, status?: "AVAILABLE" | "SOLD" | "UNAVAILABLE"): URLSearchParams {
  const params = new URLSearchParams({ type, limit: "20" });
  if (sort === "OLDEST") params.set("sort", sort);
  if (status) params.set("status", status);
  if (query.trim()) params.set("q", query.trim());
  if (type === "ITEM" && category !== "All categories") params.set("category", category === "Electronics" ? "ELECTRONICS" : category.toUpperCase());
  if (type === "ITEM" && condition !== "Any condition") params.set("condition", condition.toUpperCase());
  if (price === "Under 5,000") params.set("maxPrice", "4999.99");
  if (price === "5,000–19,999") {
    params.set("minPrice", "5000");
    params.set("maxPrice", "19999.99");
  }
  if (price === "20,000–39,999") {
    params.set("minPrice", "20000");
    params.set("maxPrice", "39999.99");
  }
  if (price === "40,000+") params.set("minPrice", "40000");
  if (cursor) params.set("cursor", cursor);
  return params;
}

export function ListingsPage({
  theme,
  onThemeChange,
  language,
  onLanguageChange,
  t,
  previewMode = false,
  onPost,
  newListingId,
  onNewListingOpened,
  adminMode = false,
  currentUserId,
  onDirtyChange = () => {},
}: {
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  language: Language;
  onLanguageChange: (language: Language) => void;
  t: Translator;
  previewMode?: boolean;
  onPost: () => void;
  newListingId?: string | null;
  onNewListingOpened?: () => void;
  adminMode?: boolean;
  currentUserId?: string;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [activeTab, setActiveTab] = useState<ListingType>("ITEM");
  const [searchOpen, setSearchOpen] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState("All categories");
  const [condition, setCondition] = useState("Any condition");
  const [price, setPrice] = useState("Any price");
  const [adminStatus, setAdminStatus] = useState<"AVAILABLE" | "SOLD" | "UNAVAILABLE">("AVAILABLE");
  const [sort, setSort] = useState<"NEWEST" | "OLDEST">("NEWEST");
  const [selectedListing, setSelectedListing] = useState<PreviewListing | null>(null);
  const [viewStack, setViewStack] = useState<ViewRoute[]>([]);
  const [feedListings, setFeedListings] = useState<PreviewListing[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [feedStatus, setFeedStatus] = useState<"loading" | "ready" | "error">(previewMode ? "ready" : "loading");
  const [feedError, setFeedError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [editingListingId, setEditingListingId] = useState<string | null>(null);
  const [confirmDeleteOnOpen, setConfirmDeleteOnOpen] = useState(false);
  const [ownerActionMessage, setOwnerActionMessage] = useState("");
  const swipeStart = useRef<{ x: number; y: number; blocked: boolean } | null>(null);
  const feedCacheRef = useRef<Map<string, { items: PreviewListing[]; nextCursor: string | null }>>(new Map());

  useEffect(() => {
    if (!newListingId) return;
    feedCacheRef.current.clear();
    setActiveTab("ITEM");
    setViewStack([{ kind: "listing", listingId: newListingId }]);
    onNewListingOpened?.();
  }, [newListingId, onNewListingOpened]);

  const switchTab = (tab: ListingType) => {
    setActiveTab(tab);
    setQuery("");
    setSearchOpen(false);
    setShowFilters(false);
    setCategory("All categories");
    setCondition("Any condition");
    setPrice("Any price");
    setAdminStatus("AVAILABLE");
  };

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const previewFeed = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const sourceListings = previewMode ? previewListings : [];
    const filtered = sourceListings.filter((listing) => {
      if (listing.type !== activeTab) return false;
      const matchesQuery = `${listing.title} ${listing.address ?? ""}`
        .toLocaleLowerCase()
        .includes(normalizedQuery);
      const matchesCategory = activeTab !== "ITEM" || category === "All categories" || listing.category === category;
      const matchesCondition = activeTab !== "ITEM" || condition === "Any condition" || listing.condition === condition;
      const matchesPrice = price === "Any price" || (listing.price !== null && (
        price === "Under 5,000" ? listing.price < 5_000 :
          price === "5,000–19,999" ? listing.price >= 5_000 && listing.price < 20_000 :
            price === "20,000–39,999" ? listing.price >= 20_000 && listing.price < 40_000 :
              listing.price >= 40_000
      ));
      return matchesQuery && matchesCategory && matchesCondition && matchesPrice;
    });
    return sort === "OLDEST" ? filtered.slice().reverse() : filtered;
  }, [activeTab, category, condition, price, previewMode, query, sort]);

  useEffect(() => {
    if (previewMode) return;
    const params = buildFeedParams(activeTab, query, category, condition, price, sort, undefined, adminMode ? adminStatus : undefined);
    const requestUrl = `${adminMode ? "/admin/listings" : "/listings"}?${params.toString()}`;
    const cached = feedCacheRef.current.get(requestUrl);
    if (cached) {
      setFeedListings(cached.items);
      setNextCursor(cached.nextCursor);
      setFeedError("");
      setFeedStatus("ready");
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setFeedStatus("loading");
      setFeedError("");
      setNextCursor(null);
      void apiRequest<ListingFeedResponse>(requestUrl, { signal: controller.signal })
        .then((response) => {
          const items = response.items.map(toCardListing);
          if (feedCacheRef.current.size >= 20) {
            const oldestKey = feedCacheRef.current.keys().next().value;
            if (oldestKey !== undefined) feedCacheRef.current.delete(oldestKey);
          }
          feedCacheRef.current.set(requestUrl, { items, nextCursor: response.nextCursor });
          setFeedListings(items);
          setNextCursor(response.nextCursor);
          setFeedStatus("ready");
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setFeedError(error instanceof Error ? error.message : t("feedLoadFailed"));
          setFeedStatus("error");
        });
    }, query ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeTab, adminMode, adminStatus, category, condition, price, previewMode, query, retryKey, sort, t]);

  const listings = previewMode ? previewFeed : feedListings;

  if (editingListingId) return <div className="mx-auto min-h-dvh w-full max-w-[390px] bg-(--nm-bg) px-4 pb-28 pt-4 text-(--nm-text) md:max-w-3xl">
    <ListingEditor
      key={editingListingId}
      listingId={editingListingId}
      t={t}
      onDirtyChange={onDirtyChange}
      onBack={() => { setEditingListingId(null); onDirtyChange(false); }}
      onSaved={() => { feedCacheRef.current.clear(); setEditingListingId(null); onDirtyChange(false); setRetryKey((value) => value + 1); }}
    />
  </div>;

  const hasActiveFilters = category !== "All categories" || condition !== "Any condition" || price !== "Any price" || adminMode && adminStatus !== "AVAILABLE";

  const refreshFeed = () => {
    if (feedStatus === "loading") return;
    feedCacheRef.current.clear();
    setFeedError("");
    setFeedStatus("loading");
    setNextCursor(null);
    setRetryKey((key) => key + 1);
  };

  const clearFilters = () => {
    setCategory("All categories");
    setCondition("Any condition");
    setPrice("Any price");
    setAdminStatus("AVAILABLE");
  };

  const openListing = (listing: PreviewListing) => {
    if (previewMode) setSelectedListing(listing);
    else setViewStack([{ kind: "listing", listingId: listing.id }]);
  };

  const popView = () => setViewStack((stack) => stack.slice(0, -1));
  const activeView = viewStack[viewStack.length - 1];

  const loadMore = async () => {
    if (!nextCursor || feedStatus === "loading") return;
    setFeedStatus("loading");
    setFeedError("");
    const params = buildFeedParams(activeTab, query, category, condition, price, sort, nextCursor, adminMode ? adminStatus : undefined);
    try {
    const response = await apiRequest<ListingFeedResponse>(`${adminMode ? "/admin/listings" : "/listings"}?${params.toString()}`);
      setFeedListings((current) => [...current, ...response.items.map(toCardListing)]);
      setNextCursor(response.nextCursor);
      setFeedStatus("ready");
    } catch (error) {
      setFeedError(error instanceof Error ? error.message : t("feedLoadFailed"));
      setFeedStatus("error");
    }
  };

  return (
    <>
    <div aria-hidden={activeView ? true : undefined} className="flex min-h-dvh flex-col bg-(--nm-page) text-(--nm-text)">
      <header className="flex min-h-[64px] w-full items-center justify-between gap-3 bg-(--nm-header) px-5 pb-1 pt-[max(6px,env(safe-area-inset-top))]">
        <div className="flex w-full items-center justify-between gap-2">
          {searchOpen ? (
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">{t("searchListings")}</span>
                <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--nm-muted)" />
                <input
                  ref={searchInputRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setQuery("");
                      setSearchOpen(false);
                    }
                  }}
                  placeholder={activeTab === "ITEM" ? t("searchItems") : t("searchRentals")}
                  type="search"
                  className="h-9 w-full rounded-xl border border-(--nm-border) bg-(--nm-surface) pl-9 pr-3 text-sm text-(--nm-text) outline-none placeholder:text-(--nm-muted) focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSearchOpen(false);
                }}
                aria-label={t("closeSearch")}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-(--nm-border) bg-(--nm-surface) text-(--nm-muted) transition-colors [@media(hover:hover)]:hover:bg-(--nm-hover) [@media(hover:hover)]:hover:text-(--nm-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
          ) : adminMode ? (
            <PageTitle icon="list" title={t("listings")} />
          ) : (
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark size="lg" />
              <div className="min-w-0">
                <h1 className="truncate text-xl font-bold leading-6 tracking-tight">Near Market</h1>
              </div>
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            {!searchOpen && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label={t("searchListings")}
                aria-expanded={searchOpen}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-(--nm-border) bg-(--nm-surface) text-(--nm-text) transition-colors hover:bg-(--nm-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
              >
                <Icon name="search" className="h-4 w-4" />
              </button>
            )}
            <AppearanceControls theme={theme} onThemeChange={onThemeChange} language={language} onLanguageChange={onLanguageChange} t={t} />
          </div>
        </div>
      </header>

      <section aria-label={t("listingType")} className="w-full px-4 pb-0 pt-1">
        <div className="mx-auto w-full max-w-[390px] md:max-w-3xl">
          <nav role="tablist" aria-label={t("listingType")} className="mx-auto flex w-full border-b border-(--nm-divider)">
            {(["ITEM", "HOUSE_RENTAL"] as const).map((tab) => (
              <button
                type="button"
                key={tab}
                role="tab"
                onClick={() => switchTab(tab)}
                aria-selected={activeTab === tab}
                className={`relative flex h-10 flex-1 items-center justify-center text-[13.5px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-500 ${activeTab === tab ? "text-brand-500" : "text-(--nm-muted)"}`}
              >
                {tab === "ITEM" ? t("items") : t("houseRentals")}
                {activeTab === tab && <span aria-hidden="true" className="absolute inset-x-0 bottom-[-1px] h-0.5 bg-brand-500" />}
              </button>
            ))}
          </nav>
        </div>
      </section>

      <main
        className="mx-auto w-full max-w-[390px] flex-1 touch-pan-y px-4 pb-28 pt-3 md:max-w-3xl"
        onTouchStart={(event) => {
          const touch = event.touches[0];
          if (!touch) return;
          const target = event.target instanceof Element ? event.target : null;
          swipeStart.current = {
            x: touch.clientX,
            y: touch.clientY,
            blocked: Boolean(target?.closest("button, input, select, textarea, a, [role='listbox'], [role='option']")),
          };
        }}
        onTouchEnd={(event) => {
          const start = swipeStart.current;
          swipeStart.current = null;
          const touch = event.changedTouches[0];
          if (!start || start.blocked || !touch) return;
          const deltaX = touch.clientX - start.x;
          const deltaY = touch.clientY - start.y;
          if (Math.abs(deltaX) < 60 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;
          switchTab(deltaX < 0 ? "HOUSE_RENTAL" : "ITEM");
        }}
        onTouchCancel={() => { swipeStart.current = null; }}
      >
        {showFilters && (
          <SurfaceCard id="listing-filters" aria-label={t("filters")} className="mb-4 p-3">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-(--nm-muted)">{t("filters")}</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={clearFilters}
                  disabled={!hasActiveFilters}
                  className="rounded px-1 py-1 text-xs font-semibold text-brand-500 hover:bg-(--nm-hover) disabled:cursor-default disabled:text-(--nm-muted) disabled:opacity-60"
                >
                  {t("clearFilters")}
                </button>
                <button type="button" onClick={() => setShowFilters(false)} className="flex h-7 w-7 items-center justify-center rounded-full text-(--nm-muted) hover:bg-(--nm-hover)" aria-label={t("closeFilters")}><Icon name="close" className="h-4 w-4" /></button>
              </div>
            </div>
            <div className={`grid gap-2 ${activeTab === "ITEM" && adminMode ? "grid-cols-2" : activeTab === "ITEM" ? "grid-cols-3" : "grid-cols-1"}`}>
              {adminMode && <FilterDropdown
                label={t("listingStatusFilter")}
                value={adminStatus}
                onChange={(value) => setAdminStatus(value as "AVAILABLE" | "SOLD" | "UNAVAILABLE")}
                options={[
                  { value: "AVAILABLE", label: t("available") },
                  { value: "SOLD", label: t("sold") },
                  { value: "UNAVAILABLE", label: t("unavailable") },
                ]}
              />}
              {activeTab === "ITEM" && (
                <>
                  <FilterDropdown
                    label={t("category")}
                    value={category}
                    onChange={setCategory}
                    options={[
                      { value: "All categories", label: t("allCategories") },
                      { value: "Electronics", label: t("electronics") },
                      { value: "Clothing", label: t("clothing") },
                      { value: "Furniture", label: t("furniture") },
                      { value: "Other", label: t("other") },
                    ]}
                  />
                  <FilterDropdown
                    label={t("condition")}
                    value={condition}
                    onChange={setCondition}
                    options={[
                      { value: "Any condition", label: t("anyCondition") },
                      { value: "New", label: t("new") },
                      { value: "Used", label: t("used") },
                    ]}
                  />
                </>
              )}
              <FilterDropdown
                label={t("price")}
                value={price}
                onChange={setPrice}
                options={[
                  { value: "Any price", label: t("anyPrice") },
                  { value: "Under 5,000", label: t("under5000") },
                  { value: "5,000–19,999", label: t("5000To20000") },
                  { value: "20,000–39,999", label: t("20000To40000") },
                  { value: "40,000+", label: t("40000Plus") },
                ]}
              />
            </div>
          </SurfaceCard>
        )}
        <div className="mb-[10px] flex items-center justify-between gap-2">
          <p className="tabular-nums text-[12.5px] text-(--nm-secondary)">{listings.length} {t(listings.length === 1 ? "listing" : "listingCountPlural")}</p>
          <div className="flex items-center gap-1">
            {!previewMode && <RefreshButton onClick={refreshFeed} refreshing={feedStatus === "loading"} label="refreshListings" t={t} />}
            <button
              type="button"
              onClick={() => setShowFilters((visible) => !visible)}
              aria-expanded={showFilters}
              aria-controls="listing-filters"
              className={`relative flex h-8 items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${showFilters ? "bg-(--nm-accent-soft) text-brand-700" : "text-(--nm-secondary) hover:bg-(--nm-hover) hover:text-(--nm-text)"}`}
            >
              <Icon name="filter" className="h-3.5 w-3.5 shrink-0" />
              <span>{t("filter")}</span>
              {hasActiveFilters && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-brand-500" />}
            </button>
            <FilterDropdown
              label={t("sortBy")}
              value={sort}
              onChange={(value) => setSort(value as "NEWEST" | "OLDEST")}
              variant="sort"
              options={[
                { value: "NEWEST", label: t("newestFirst") },
                { value: "OLDEST", label: t("oldestFirst") },
              ]}
            />
          </div>
        </div>
        {feedStatus === "loading" && !previewMode && feedListings.length === 0 ? (
          <div className="grid gap-2 md:grid-cols-2" role="status" aria-label={t("loadingListings")}>
            <ListingCardSkeleton />
            <ListingCardSkeleton />
            <ListingCardSkeleton />
          </div>
        ) : feedStatus === "error" && !previewMode && feedListings.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <p role="alert" className="text-sm text-(--nm-muted)">{feedError || t("feedLoadFailed")}</p>
            <button type="button" onClick={refreshFeed} className="rounded-lg bg-(--nm-action) px-4 py-2 text-xs font-bold text-white transition-colors [@media(hover:hover)]:hover:bg-(--nm-action-hover)">{t("retry")}</button>
          </div>
        ) : listings.length ? (
          <div className="grid gap-2 md:grid-cols-2">
            {feedStatus === "error" && !previewMode && <p role="alert" className="text-sm text-(--nm-muted)">{feedError || t("feedLoadFailed")}</p>}
            {listings.map((listing) => <ListingCard
              key={listing.id}
              listing={listing}
              onDetails={openListing}
              t={t}
              adminMode={adminMode}
              owner={!adminMode && Boolean(currentUserId) && listing.sellerId === currentUserId}
              onEdit={(ownedListing) => setEditingListingId(ownedListing.id)}
              onStatusChange={(ownedListing) => {
                void updateListingStatus(ownedListing.id, ownedListing.type === "ITEM" ? "SOLD" : "UNAVAILABLE").then(() => {
                  feedCacheRef.current.clear();
                  setFeedListings((current) => current.filter((item) => item.id !== ownedListing.id));
                  setOwnerActionMessage(t("statusUpdated"));
                }).catch(() => setOwnerActionMessage(t("statusUpdateFailed")));
              }}
              onDelete={(ownedListing) => {
                if (previewMode) setSelectedListing(ownedListing);
                else {
                  setConfirmDeleteOnOpen(true);
                  setViewStack([{ kind: "listing", listingId: ownedListing.id }]);
                }
              }}
            />)}
            {!previewMode && nextCursor && <button type="button" onClick={() => void loadMore()} className="mx-auto rounded-lg px-4 py-2 text-xs font-bold text-brand-500 disabled:opacity-60" disabled={feedStatus === "loading"}>{t("loadMore")}</button>}
          </div>
        ) : (
          <div className="flex min-h-[170px] flex-col items-center justify-center px-6 py-7 text-center">
            <Icon name={activeTab === "ITEM" ? "search" : "home"} className="mb-3 h-[30px] w-[30px] text-(--nm-muted)" />
            <p className="text-sm font-bold text-(--nm-text)">{t("noListingsFound")}</p>
            <p className="mt-1 text-xs text-(--nm-muted)">{t("changeSearchOrFilters")}</p>
            <button type="button" onClick={onPost} className="mt-4 rounded-lg bg-(--nm-action) px-4 py-2 text-xs font-bold text-white">{t("post")}</button>
          </div>
        )}
        {ownerActionMessage && <p role={ownerActionMessage === t("statusUpdateFailed") ? "alert" : "status"} className="mt-3 text-center text-xs text-(--nm-secondary)">{ownerActionMessage}</p>}
      </main>

      {selectedListing && <ListingDetailsDialog
        key={`${selectedListing.id}-${confirmDeleteOnOpen}`}
        listing={selectedListing}
        onClose={() => { setSelectedListing(null); setConfirmDeleteOnOpen(false); }}
        t={t}
        owner={!adminMode && Boolean(currentUserId) && selectedListing.sellerId === currentUserId}
        confirmDeleteOnOpen={confirmDeleteOnOpen}
        onDelete={async () => {
          await deleteListing(selectedListing.id);
          invalidateImages([selectedListing.image]);
          setFeedListings((current) => current.filter((item) => item.id !== selectedListing.id));
          setSelectedListing(null);
          setConfirmDeleteOnOpen(false);
        }}
      />}
      </div>
      {!previewMode && activeView && <ListingViews
        route={activeView}
        theme={theme}
        onThemeChange={onThemeChange}
        language={language}
        onLanguageChange={onLanguageChange}
        t={t}
        adminMode={adminMode}
        onBack={() => { setConfirmDeleteOnOpen(false); popView(); }}
        currentUserId={currentUserId}
        confirmDeleteOnOpen={confirmDeleteOnOpen}
        onEditListing={(listingId) => { setViewStack([]); setEditingListingId(listingId); }}
        onOwnerChanged={() => { feedCacheRef.current.clear(); setRetryKey((key) => key + 1); }}
        onListingRemoved={() => { feedCacheRef.current.clear(); setViewStack([]); setConfirmDeleteOnOpen(false); setRetryKey((key) => key + 1); }}
        onSeller={(sellerId) => setViewStack((stack) => [...stack, { kind: "seller", sellerId }])}
        onListing={(listingId) => setViewStack((stack) => [...stack, { kind: "listing", listingId }])}
      />}
    </>
  );
}
